import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { type Server, createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { requireTools } from '../../testing/require-tools';

import { QUEUE_FILES, RUN_INTERVAL_SECONDS } from './agent.logic';

// run.sh runs gh unattended as Håkan, so every gh call must be a read
const SCRIPT = readFileSync(
  fileURLToPath(new URL('../../../agent-queue/run.sh', import.meta.url)),
  'utf8'
);

const READS = [
  /^gh pr list /,
  /^gh api graphql -f query="\$PR_QUERY" /,
  // The apply list's reads: the production deploy of a merge commit, the files a PR added
  /^gh api "repos\/codeware-sthlm\/cdwr\/actions\/workflows\/fly-deployment\.yml\/runs\?head_sha=\$1&per_page=5" /,
  /^gh api --paginate "repos\/codeware-sthlm\/cdwr\/pulls\/\$pr\/files" /,
  // read_deploy: the push runs of a merge commit (one list), the deploy's jobs and annotations
  /^gh api "repos\/codeware-sthlm\/cdwr\/(actions\/(runs\?head_sha=|runs\/\$rid\/jobs\?per_page=100)|check-runs\/\$job\/annotations)/,
  // later_deploy: the successful push deploys on main since a merge
  /^gh api "repos\/codeware-sthlm\/cdwr\/actions\/workflows\/fly-deployment\.yml\/runs\?branch=main&event=push&status=success&created=%3E%3D\$merged&per_page=100" /,
  // open_revert: the PR's commit count and files
  /^gh api "repos\/codeware-sthlm\/cdwr\/pulls\/\$pr" --jq '\.commits' /,
  /^gh api --paginate "repos\/codeware-sthlm\/cdwr\/pulls\/\$pr\/files\?per_page=100" /,
  // watch_prs: main's branch rules, for the paths a PR needs Håkan's review on
  // and desk_pr_check's, for a merge
  /^gh api '?repos\/codeware-sthlm\/cdwr\/rules\/branches\/main(\?per_page=100)?'?( 2>\/dev\/null)?\)/
];

// page_warn and page_check as written in run.sh, for the steps that call them
const PAGE_CHECK = SCRIPT.slice(
  SCRIPT.indexOf('page_warn() {'),
  SCRIPT.indexOf('\n}\n', SCRIPT.indexOf('page_check() {')) + 3
);

// The Copilot request and the merge command (the desk's, and the watch's own) are run.sh's only
// GitHub writes, in copilot_request and desk_pr_act
const COPILOT_REQUEST =
  SCRIPT.match(/^copilot_request\(\) \{\n[\s\S]*?\n\}\n/m)?.[0] ?? '';
const DESK_PR_ACT =
  SCRIPT.match(/^desk_pr_act\(\) \{\n[\s\S]*?\n\}\n/m)?.[0] ?? '';

const DESK_PR_CHECK =
  SCRIPT.match(/^desk_pr_check\(\) \{\n[\s\S]*?\n\}\n/m)?.[0] ?? '';

// The revert PR (a failed health check after a self-merge) is the one more write: it is opened as the
// app, after app_session, from open_revert
const OPEN_REVERT =
  SCRIPT.match(/^open_revert\(\) \{\n[\s\S]*?\n\}\n/m)?.[0] ?? '';

const ghCalls = (text: string) =>
  text
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .flatMap((line) => line.match(/\bgh\s.*/g) ?? []);

describe('run.sh', () => {
  const calls = ghCalls(
    SCRIPT.replace(DESK_PR_ACT, '')
      .replace(COPILOT_REQUEST, '')
      .replace(OPEN_REVERT, '')
  );

  it('calls gh', () => {
    expect(calls.length).toBeGreaterThan(0);
  });

  it.each(calls)('only reads: %s', (call) => {
    expect(READS.some((read) => read.test(call))).toBe(true);
  });

  it('writes to GitHub only in copilot_request, desk_pr_act and open_revert, as the app', () => {
    expect(COPILOT_REQUEST).not.toBe('');
    expect(DESK_PR_ACT).not.toBe('');
    expect(OPEN_REVERT).not.toBe('');
    const notRead = (call: string) => !READS.some((read) => read.test(call));
    expect(ghCalls(COPILOT_REQUEST).filter(notRead)).toEqual([
      'gh api -X POST "repos/codeware-sthlm/cdwr/pulls/$pr/requested_reviewers"'
    ]);
    expect(ghCalls(DESK_PR_ACT).filter(notRead)).toEqual([
      'gh api graphql -f query="$ENQUEUE" -f id="$id" -f oid="$oid" 2>&1)" && return 0 ;;'
    ]);
    // open_revert: one PR create, a plain push of its own branch, all after the app's session
    expect(ghCalls(OPEN_REVERT).filter(notRead)).toHaveLength(1);
    expect(ghCalls(OPEN_REVERT).filter(notRead)[0]).toMatch(
      /^gh pr create --repo codeware-sthlm\/cdwr --base main --head "\$branch"/
    );
    expect(ghCalls(OPEN_REVERT).filter((c) => !notRead(c))).toHaveLength(2);
    const session = OPEN_REVERT.indexOf('app_session');
    expect(session).toBeGreaterThan(-1);
    expect(session).toBeLessThan(OPEN_REVERT.indexOf('gh api'));
    expect(session).toBeLessThan(OPEN_REVERT.indexOf('git -C "$wt" push'));
    expect(
      OPEN_REVERT.split('\n').filter((l) => l.includes('git -C "$wt" push'))
    ).toEqual([
      '    git -C "$wt" push -q origin "HEAD:refs/heads/$branch" >/dev/null 2>&1 || fail "the push of $branch was refused"'
    ]);
    expect(OPEN_REVERT).not.toContain('gh_read');
    expect(OPEN_REVERT).not.toContain('GH_TOKEN=');
    // No force: the worktree clean-up's own --force is not a push
    expect(OPEN_REVERT).not.toMatch(/push[^\n]*(--force|\+HEAD|\+refs)/);
    expect(SCRIPT.match(/\bgh pr create\b/g)).toHaveLength(1);
    // The app's token first, then Håkan's token, with no fallback to the signed-in user
    expect(COPILOT_REQUEST.indexOf('if gh_identity; then')).toBeLessThan(
      COPILOT_REQUEST.indexOf('"${request[@]}"')
    );
    expect(
      COPILOT_REQUEST.split('\n').filter(
        (line) =>
          line.includes('"${request[@]}"') &&
          !line.includes('GH_TOKEN="$token"')
      )
    ).toHaveLength(1);
    expect(DESK_PR_ACT.indexOf('gh_identity ||')).toBeLessThan(
      DESK_PR_ACT.indexOf('case "$kind"')
    );
    expect(COPILOT_REQUEST).not.toContain('gh_read');
    expect(DESK_PR_ACT).not.toContain('gh_read');
    // Copilot is requested only through copilot_request
    expect(SCRIPT.match(/\brequested_reviewers\b/g)).toHaveLength(1);
    expect(SCRIPT.split('"$ENQUEUE"')).toHaveLength(2);
  });

  // The suggest session reads review threads through the read-only wrapper, never raw GraphQL
  it('allows the suggest session no raw gh api', () => {
    expect(SCRIPT).toContain(
      '"Bash(tools/cdwr/agent-queue/gh-review.sh threads *)"'
    );
    expect(SCRIPT).not.toContain('Bash(gh api');
  });

  // Tool search hides the Linear tools from a run limited by --tools
  it('runs claude without tool search', () => {
    expect(SCRIPT).toMatch(
      /^\s*"\$\{claude_env\[@\]\}" ENABLE_TOOL_SEARCH=false "\$\{claude_launch\[@\]\}" -p /m
    );
    // The plan-only, suggest, devlog, review and triage runs all go through the launcher
    expect(
      SCRIPT.match(/ENABLE_TOOL_SEARCH=false "\$\{claude_launch\[@\]\}" -p /g)
    ).toHaveLength(5);
    expect(SCRIPT).not.toMatch(/ENABLE_TOOL_SEARCH=false claude /);
    expect(SCRIPT).not.toMatch(/^\s*claude -p /m);
  });

  // A dark wake has no network; that is not a Linear failure worth a record
  it('skips offline before the first Linear call', () => {
    const offline = SCRIPT.indexOf('if offline; then');
    expect(offline).toBeGreaterThan(0);
    expect(offline).toBeLessThan(SCRIPT.search(/\$\(linear "/));
  });

  // A paused tick publishes queue_state, the devlog's next run included
  it('defines the devlog gate before the paused tick records the state', () => {
    const paused = SCRIPT.indexOf('if $paused; then');
    expect(paused).toBeGreaterThan(0);
    for (const fn of ['stamp_age', 'devlog_gate', 'devlog_next']) {
      const at = SCRIPT.search(new RegExp(`^${fn}\\(\\) \\{`, 'm'));
      expect(at).toBeGreaterThan(0);
      expect(at).toBeLessThan(paused);
    }
  });

  it('leaves planned tickets out of the plan-only selection', () => {
    expect(SCRIPT).toContain('select((status_rows | length) == 0)');
    expect(SCRIPT).toMatch(
      /identifier\n\s+description\n\s+state \{ type \}\n\s+labels \{ nodes \{ name \} \}\n\s+inverseRelations/
    );
  });

  it('counts an offered ticket carrying agent:planned as planned', () => {
    const planned = SCRIPT.slice(SCRIPT.indexOf("read -r -d '' PLANNED"));
    expect(planned).toContain(
      'labels: { some: { name: { in: ["agent:needs-input", "agent:planned"] } } }'
    );
    expect(planned).toContain('.name == "agent:planned"');
    expect(planned).toContain('record planned "$id"');
    expect(planned).toContain(
      'notice info plan "$id: plan approved, an implementing run follows"'
    );
    expect(planned).toContain(
      'notice action plan "$id: plan ready, needs your approval"'
    );
  });

  it('fails a clean run that planned nothing', () => {
    expect(SCRIPT).toMatch(/note "fail: planned nothing/);
  });

  // A plan-only run beside a live session raced its claim
  describe('a live /work-queue session', () => {
    const plan = SCRIPT.slice(
      SCRIPT.indexOf('if $check; then\n  print -r -- "triage: $(triage_gate)"')
    );

    it('holds the plan-only launch with a note, no row and no notice', () => {
      const line =
        'hold="$(session_hold)"; [[ -n "$hold" ]] && { note "$hold"; exit 0; }';
      const at = plan.indexOf(line);
      expect(at).toBeGreaterThan(0);
      expect(at).toBeLessThan(plan.indexOf('to_main planning'));
      expect(at).toBeLessThan(
        plan.indexOf('"${claude_launch[@]}" -p "/work-queue')
      );
    });

    it('says so on --check in place of the tickets it would plan', () => {
      const check = plan.slice(0, plan.indexOf('\nfi\n'));
      const line =
        'hold="$(session_hold)"; [[ -n "$hold" ]] && { print -r -- "$hold"; exit 0; }';
      expect(check.indexOf(line)).toBeGreaterThan(0);
      expect(check.indexOf(line)).toBeLessThan(
        check.indexOf('would plan one of')
      );
    });

    // A session at the limit starts no new ticket, so planning goes on beside it; an unread
    // state waits a tick rather than racing a session
    it.each([
      ['{"state":"alive","full":false}', 'a /work-queue session is alive'],
      ['{"state":"waiting","full":false}', 'a /work-queue session is alive'],
      ['{"state":"unread"}', 'the session state is unread'],
      ['{"state":"alive","full":true}', ''],
      ['{"state":"stopped","full":false}', ''],
      ['{"state":"none"}', '']
    ])('session_hold on %s says "%s"', (session, hold) => {
      const fn = SCRIPT.slice(
        SCRIPT.indexOf('session_hold() {'),
        SCRIPT.indexOf('\n}\n', SCRIPT.indexOf('session_hold() {')) + 3
      );
      const result = spawnSync(
        'zsh',
        ['-c', `${fn}attended_session='${session}'; session_hold`],
        { encoding: 'utf8' }
      );
      if (hold) expect(result.stdout).toMatch(`skip: ${hold}`);
      else expect(result.stdout).toBe('');
    });

    it('leaves launched implement sessions out, and holds until attended reads them', () => {
      expect(SCRIPT).toContain(`attended_session='{"state":"unread"}'\n`);
      expect(SCRIPT).toContain(
        `'include "watch"; include "guard"; [ .[] | select(.kind != "implement") ] | session_state($now) + { full: ($v.used >= $v.limit) }'`
      );
    });
  });

  it('turns a run that found the ticket claimed into a skip', () => {
    const tail = SCRIPT.slice(SCRIPT.indexOf("read -r -d '' PLANNED"));
    expect(tail).toContain("grep -E '^not planned: COD-[0-9]+ · .+$'");
    const skip = tail.indexOf(
      'note "skip: ${not_planned%% · *} not planned, ${not_planned#* · }"'
    );
    expect(skip).toBeGreaterThan(0);
    expect(skip).toBeLessThan(tail.indexOf('note "fail: planned nothing'));
    // The notice belongs to the failure branch only
    expect(
      tail.slice(skip, tail.indexOf('elif (( rc == 0 && planned == 0 ))'))
    ).not.toContain('notice');
  });

  // wait.sh keeps <id>.seen per session; it goes with the session, and an orphan is swept
  it('removes the .seen file with its session, and orphans', () => {
    expect(SCRIPT).toContain(
      'rm -f "$f" "${f%.json}.watcher" "${f%.json}.seen"'
    );
    expect(SCRIPT).toContain('[[ -f "${w%.seen}.json" ]] || rm -f "$w"');
  });

  // The watcher's liveness comes from <id>.watcher, not from the session JSON
  it('reads the watcher pid from the .watcher file', () => {
    expect(SCRIPT).toContain('"${f%.json}.watcher"');
    expect(SCRIPT).not.toContain('watcherPid');
  });

  // `cdwr agent status` and the Desk read the queue view by these markers
  it('launches through watch.jq and implement.sh, detached', () => {
    expect(SCRIPT).toContain(
      '\'include "watch"; include "guard"; launch($g)\''
    );
    expect(SCRIPT).toContain('nohup "$HOME_DIR/implement.sh"');
    expect(SCRIPT).toContain('print -r -- "launch: ');
    expect(SCRIPT).not.toContain('launch-pick:');
    expect(SCRIPT).toContain('AGENT_QUEUE_IMPLEMENT_CAP_USD:-40');
  });

  it('keys attended.json by the launch candidate and keeps the pick in the fallback', () => {
    expect(SCRIPT).toContain('pick: ($d.pick | if . == null then null else');
    expect(SCRIPT).toContain('session: $s.state, launch: $a}');
    expect(SCRIPT).toContain(
      '{action: "skip", reason: $r, key: null, pick: (if .verdict == "run"'
    );
  });

  // COD-657: the Mac plans and notifies; implement sessions start in the container only
  it('turns a launch into a notice off the container, before anything acts on it', () => {
    const guard =
      'if [[ "${AGENT_QUEUE_HOST:-}" != container && "$(jq -r \'.action\' <<<"$decision")" == launch ]]; then\n' +
      '    decision="$(jq -c \'.action = "notify" | .reason = "implement runs only in the container"\' <<<"$decision")"\n' +
      '  fi\n';
    expect(SCRIPT).toContain(guard);
    const at = SCRIPT.indexOf(guard);
    expect(
      SCRIPT.indexOf('\'include "watch"; include "guard"; launch($g)\'')
    ).toBeLessThan(at);
    expect(at).toBeLessThan(SCRIPT.indexOf('print -r -- "launch: '));
    expect(at).toBeLessThan(
      SCRIPT.indexOf(
        'local action; action="$(jq -r \'.action\' <<<"$decision")"'
      )
    );
  });

  it('keeps the start notice as the fallback when a guard refuses', () => {
    expect(SCRIPT).toContain('Not launched: ');
    expect(SCRIPT).toContain('Start /work-queue.');
  });

  it('prints and records the queue view', () => {
    expect(SCRIPT).toContain('print -r -- "queue-view: $queue_view"');
  });

  // run.sh tells an out-of-date install by reading this constant from origin/main
  it('reads the run interval the way agent.logic.ts declares it', () => {
    const pattern = SCRIPT.match(/^INTERVAL_SED='(.*)'$/m)?.[1];
    expect(pattern).toContain('RUN_INTERVAL_SECONDS = ');
    const logic = fileURLToPath(new URL('./agent.logic.ts', import.meta.url));
    const out = execFileSync('sed', ['-n', pattern as string, logic], {
      encoding: 'utf8'
    });
    expect(out.trim()).toBe(String(RUN_INTERVAL_SECONDS));
  });

  // The cap is told from the result JSON, not from the wording of a log line
  it('reads the budget cap and cost from the run result', () => {
    expect(SCRIPT).toMatch(/^ {2}--output-format json \\$/m);
    expect(SCRIPT).toContain(`.subtype // empty' "$result"`);
    expect(SCRIPT).toContain('== error_max_budget_usd ]]');
    expect(SCRIPT).toContain(`.total_cost_usd // empty' "$result"`);
    expect(SCRIPT).not.toContain('Exceeded USD budget');
  });

  // The verdict comes from watch.jq, never from logic copied into run.sh
  it('computes the attended line with watch.jq', () => {
    expect(SCRIPT).toContain(
      `'include "watch"; include "guard"; .data.issues.nodes | attended($now; $limit; $watch; $waits; $renovate; $session)'`
    );
    expect(SCRIPT).toContain('--argjson session "$session"');
    // The session is read before the pick, which takes it
    expect(SCRIPT.indexOf('session_state($now)')).toBeLessThan(
      SCRIPT.indexOf(
        'attended($now; $limit; $watch; $waits; $renovate; $session)'
      )
    );
    expect(SCRIPT).toContain(
      `'include "watch"; include "guard"; .data.issues.nodes | queue_view($now; $limit; $watch; $session; $waits; $renovate)'`
    );
    expect(SCRIPT).toContain('--argjson renovate "$renovate"');
  });

  // The desk sets the limit in a file; no literal 5 may bypass it
  it('takes the limit from queue_limit, not a literal', () => {
    expect(SCRIPT).not.toContain('; 5;');
    expect(
      SCRIPT.match(/--argjson limit "\$\(queue_limit "\$HOME_DIR"\)"/g)
    ).toHaveLength(2);
  });

  // The parked tickets' PR reads live in waits.sh, installed beside run.sh
  it('reads parked waits once through waits.sh', () => {
    expect(SCRIPT).toContain('source "${0:A:h}/waits.sh"');
    expect(SCRIPT.match(/parked_waits <<</g)).toHaveLength(1);
    expect(SCRIPT).toMatch(/^attended$/m);
    expect(SCRIPT).toContain('print -r -- "attended: $attended_line"');
  });

  it('notices a missing session without naming a ticket for /work-queue', () => {
    expect(SCRIPT).toContain('no session running');
    expect(SCRIPT).toContain('Start /work-queue.');
    expect(SCRIPT).not.toMatch(/\/work-queue \$/);
    expect(SCRIPT).not.toMatch(/\/work-queue \S*COD-/);
  });

  // Its warn rows land in runs.jsonl before the run's own row is sent
  it('records activity before the queue state and the run row', () => {
    const exit = SCRIPT.slice(SCRIPT.indexOf('on_exit() {'));
    expect(exit.indexOf('  record_activity')).toBeGreaterThan(-1);
    expect(exit.indexOf('  record_activity')).toBeLessThan(
      exit.indexOf('  record_queue_state')
    );
    expect(exit.indexOf('  record_activity')).toBeLessThan(
      exit.indexOf('  record_run')
    );
  });

  it('reads the area history right after the activity', () => {
    const exit = SCRIPT.slice(SCRIPT.indexOf('on_exit() {'));
    const at = (call: string) => exit.indexOf(`  ${call}\n`);
    expect(at('record_area_history')).toBeGreaterThan(at('record_activity'));
    expect(at('record_area_history')).toBeLessThan(at('own_self_deploy'));
  });

  it('asks Linear for the states and labels a reopen or cancel needs', () => {
    const query = SCRIPT.slice(
      SCRIPT.indexOf("read -r -d '' AREA_HISTORY_QUERY"),
      SCRIPT.indexOf('record_area_history() {')
    );
    expect(query).toContain('fromState { name type }');
    expect(query).toContain('toState { name type }');
    expect(query).toContain('addedLabels { name }');
  });

  // The own events keep what the activity row says about the run apart from them
  it('keeps and sends the own events after the activity and before the queue state', () => {
    const exit = SCRIPT.slice(SCRIPT.indexOf('on_exit() {'));
    const at = (call: string) => exit.indexOf(`  ${call}\n`);
    expect(at('own_self_deploy')).toBeGreaterThan(at('record_activity'));
    expect(at('own_send')).toBeGreaterThan(at('own_self_deploy'));
    expect(at('own_send')).toBeLessThan(at('record_queue_state'));
  });

  it('reads the id and the opener of each review thread', () => {
    const query = SCRIPT.slice(
      SCRIPT.indexOf("read -r -d '' PR_QUERY"),
      SCRIPT.indexOf('GQL\n', SCRIPT.indexOf("read -r -d '' PR_QUERY") + 40)
    );
    expect(query).toMatch(/reviewThreads[\s\S]*\n\s+id\n\s+isResolved/);
    expect(query).toContain(
      'opener: comments(first: 1) { nodes { author { login } } }'
    );
  });

  it('sends the area events right after the own events', () => {
    const exit = SCRIPT.slice(SCRIPT.indexOf('on_exit() {'));
    expect(exit).toMatch(
      /\n {2}own_send\n {2}area_send\n {2}guard_propose\n {2}keep_state/
    );
  });
});

// Linear closes a ticket as Done, Canceled or Duplicate: a state filter that names canceled must
// name duplicate too. The shell queries' one check; watch.jq has `closed_types`, the desk
// `CLOSED_STATES`.
describe('Linear state type filters', () => {
  const QUEUE_DIR = fileURLToPath(
    new URL('../../../agent-queue', import.meta.url)
  );
  const sources = ['run.sh', 'lib.sh'].map((name) => ({
    name,
    text: readFileSync(join(QUEUE_DIR, name), 'utf8')
  }));
  // `state: { type: { ... } }`, also the one inside `parent: { ... }`
  const filters = sources.flatMap(({ name, text }) =>
    text
      .split('\n')
      .filter((line) => /state: \{ type: \{/.test(line))
      .map((line) => ({ name, line: line.trim() }))
  );
  const naming = filters.filter(({ line }) => line.includes('canceled'));

  it('finds the filters that name canceled', () => {
    expect(naming.length).toBeGreaterThan(0);
  });

  it.each(naming.map(({ name, line }) => [name, line]))(
    '%s names duplicate beside canceled: %s',
    (_name, line) => {
      expect(line).toContain('"duplicate"');
    }
  );

  it('leaves no neq: "canceled" filter', () => {
    for (const { name, text } of sources) {
      expect([name, text.includes('neq: "canceled"')]).toEqual([name, false]);
    }
  });

  // The ready selection runs the real watch.jq on the program run.sh holds
  describe('the plan-only ready selection', () => {
    requireTools('jq');
    const program =
      SCRIPT.match(
        /^ready="\$\(watch -r --argjson other "\$OTHER_REPOS" '([\s\S]*?)' <<<"\$resp"\)"/m
      )?.[1] ?? '';
    const select = (blockerType: string) => {
      const res = spawnSync(
        'jq',
        ['-r', '-L', QUEUE_DIR, '--argjson', 'other', '[]', program],
        {
          input: JSON.stringify({
            data: {
              issues: {
                nodes: [
                  {
                    identifier: 'COD-5',
                    description: 'A plain report.',
                    state: { type: 'backlog' },
                    labels: { nodes: [{ name: 'agent:ready' }] },
                    inverseRelations: {
                      nodes: [
                        {
                          type: 'blocks',
                          issue: {
                            identifier: 'COD-4',
                            state: { type: blockerType }
                          }
                        }
                      ]
                    }
                  }
                ]
              }
            }
          }),
          encoding: 'utf8'
        }
      );
      if (res.status !== 0) throw new Error(res.stderr);
      return res.stdout.trim();
    };

    it('is found in run.sh', () => {
      expect(program).toContain('select(blocked | not)');
    });

    it.each([
      ['completed', 'COD-5'],
      ['canceled', 'COD-5'],
      ['duplicate', 'COD-5'],
      ['started', '']
    ])('with a blocker that is %s selects %j', (type, selected) => {
      expect(select(type)).toBe(selected);
    });
  });
});

// What the queue did on its own: own.jsonl, kept 7 days and sent to own_actions
describe('run.sh own events', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;

  const sleep = (ms: number) =>
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const file = (name: string) =>
    existsSync(join(home, name))
      ? readFileSync(join(home, name), 'utf8')
      : null;
  const events = () =>
    (file('own.jsonl') ?? '')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  const put = (rows: (Record<string, unknown> | string)[]) =>
    writeFileSync(
      join(home, 'own.jsonl'),
      rows
        .map((r) => (typeof r === 'string' ? r : JSON.stringify(r)))
        .join('\n') + '\n'
    );

  // Runs the body with the functions cut out of run.sh; supabase_upsert records its arguments
  const sh = (
    body: string[],
    opts: { check?: boolean; telemetry?: boolean } = {}
  ) =>
    spawnSync(
      'zsh',
      [
        '-c',
        [
          `HOME_DIR="${home}"; OWN="${home}/own.jsonl"; check=${opts.check ?? false}`,
          'telemetry_host() { print -r -- nuc; }',
          `telemetry_on() { ${opts.telemetry === false ? 'return 1' : 'return 0'}; }`,
          `supabase_upsert() { print -r -- "$1|$2|$3|$4" >> "${home}/upsert"; }`,
          'note() { print -r -- "$*" >> "$HOME_DIR/notes"; }',
          fn('own_event'),
          fn('own_self_deploy'),
          fn('own_send'),
          ...body
        ].join('\n')
      ],
      { encoding: 'utf8', env: { PATH: process.env['PATH'] ?? '', HOME: home } }
    );
  // The detached upsert: wait for its file, or for a moment when none is due
  const upsert = () => {
    for (let i = 0; i < 50 && !existsSync(join(home, 'upsert')); i++)
      sleep(100);
    const line = file('upsert');
    if (line === null) return null;
    const [table, key, rows, mode] = line.trim().split('|');
    return {
      table,
      key,
      mode,
      rows: JSON.parse(rows as string) as Record<string, unknown>[]
    };
  };
  const quiet = () => {
    sleep(600);
    return file('upsert');
  };
  const ago = (days: number) =>
    new Date(Date.now() - days * 86_400_000).toISOString();

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'own-events-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  describe('own_event', () => {
    it('appends one line with the host and the time', () => {
      const r = sh([
        `own_event '{"event_id":"e1","kind":"merge","ticket":"COD-1","pr":5,"title":"t","target":"abc1234","result":"merged","reason":"why"}'`
      ]);
      expect(r.status).toBe(0);
      const [e, ...rest] = events();
      expect(rest).toEqual([]);
      expect(e).toMatchObject({
        event_id: 'e1',
        host: 'nuc',
        kind: 'merge',
        ticket: 'COD-1',
        pr: 5,
        title: 't',
        target: 'abc1234',
        result: 'merged',
        reason: 'why'
      });
      expect(e?.['at']).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    });

    it('keeps a given time and nulls what is missing', () => {
      sh([
        `own_event '{"event_id":"e2","kind":"deploy","result":"ok","at":"2026-01-02T03:04:05Z"}'`
      ]);
      expect(events()).toEqual([
        {
          event_id: 'e2',
          at: '2026-01-02T03:04:05Z',
          host: 'nuc',
          kind: 'deploy',
          ticket: null,
          pr: null,
          title: null,
          target: null,
          result: 'ok',
          reason: null
        }
      ]);
    });

    it('withholds a token in the text and keeps the rest', () => {
      const ghp = `ghp_${'a'.repeat(24)}`;
      const jwt = 'eyJhbGciOi.eyJzdWIiOiIx.c2lnbmF0dXJl';
      const sk = 'sk-abcdefgh12345678';
      sh([
        `own_event '${JSON.stringify({
          event_id: 'e4',
          kind: 'merge',
          result: 'merged',
          title: `push with ${ghp} failed`,
          target: `jwt ${jwt} end`,
          reason: `bad key ${sk}, retry`
        })}'`
      ]);
      expect(events()[0]).toMatchObject({
        title: 'push with (withheld) failed',
        target: 'jwt (withheld) end',
        reason: 'bad key (withheld), retry'
      });
    });

    it('withholds a long run with a digit and keeps a commit sha and a path', () => {
      const run = `Ab3${'x'.repeat(40)}`;
      const sha = 'a'.repeat(39) + '1';
      const path =
        'tools/cdwr/agent-queue/supabase/migrations/20261120120000_own_actions.sql';
      sh([
        `own_event '${JSON.stringify({
          event_id: 'e5',
          kind: 'apply',
          result: 'refused',
          title: `token ${run} leaked`,
          target: path,
          reason: `merge commit ${sha}`
        })}'`
      ]);
      expect(events()[0]).toMatchObject({
        title: 'token (withheld) leaked',
        target: path,
        reason: `merge commit ${sha}`
      });
    });

    it('is false when the event could not be kept', () => {
      mkdirSync(join(home, 'own.jsonl'));
      const r = sh([
        `own_event '{"event_id":"e6","kind":"merge","result":"merged"}' || print -r -- not-kept`
      ]);
      expect(r.stdout).toContain('not-kept');
    });

    it('does nothing with --check', () => {
      sh([`own_event '{"event_id":"e3","kind":"merge","result":"merged"}'`], {
        check: true
      });
      expect(file('own.jsonl')).toBeNull();
    });
  });

  describe('own_self_deploy', () => {
    const deploy = (d: Record<string, unknown>) =>
      writeFileSync(join(home, 'deploy.json'), JSON.stringify(d));
    const tag = 'sha-abc';

    it('records a settled deploy once and stamps it', () => {
      deploy({
        tag,
        phase: 'rolled-back',
        reason: 'health check failed',
        at: '2026-11-20T07:12:00Z'
      });
      sh(['own_self_deploy']);
      expect(events()).toEqual([
        {
          event_id: `self-deploy:${tag}:rolled-back:2026-11-20T07:12:00Z`,
          at: '2026-11-20T07:12:00Z',
          host: 'nuc',
          kind: 'self-deploy',
          ticket: null,
          pr: null,
          title: null,
          target: tag,
          result: 'rolled-back',
          reason: 'health check failed'
        }
      ]);
      expect(file('deploy-recorded')?.trim()).toBe(
        `self-deploy:${tag}:rolled-back:2026-11-20T07:12:00Z`
      );
      sh(['own_self_deploy']);
      expect(events()).toHaveLength(1);
    });

    it('records a second rollback to the same tag at another time', () => {
      deploy({ tag, phase: 'rolled-back', at: '2026-11-20T07:12:00Z' });
      sh(['own_self_deploy']);
      deploy({ tag, phase: 'rolled-back', at: '2026-11-20T09:30:00Z' });
      sh(['own_self_deploy']);
      expect(events().map((e) => e['event_id'])).toEqual([
        `self-deploy:${tag}:rolled-back:2026-11-20T07:12:00Z`,
        `self-deploy:${tag}:rolled-back:2026-11-20T09:30:00Z`
      ]);
    });

    it.each(['ok', 'stuck'])('records phase %s', (phase) => {
      deploy({ tag, phase });
      sh(['own_self_deploy']);
      expect(events()).toMatchObject([
        {
          event_id: `self-deploy:${tag}:${phase}:`,
          result: phase,
          reason: null
        }
      ]);
    });

    it('takes the time only when it looks like one', () => {
      deploy({ tag, phase: 'ok', at: 'yesterday' });
      sh(['own_self_deploy']);
      expect(events()[0]?.['at']).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(events()[0]?.['at']).not.toBe('yesterday');
    });

    it.each(['checking', 'superseded'])(
      'records nothing for phase %s',
      (phase) => {
        deploy({ tag, phase });
        sh(['own_self_deploy']);
        expect(file('own.jsonl')).toBeNull();
        expect(file('deploy-recorded')).toBeNull();
      }
    );

    it('records a new phase of the same tag again', () => {
      deploy({ tag, phase: 'stuck' });
      sh(['own_self_deploy']);
      deploy({ tag, phase: 'ok' });
      sh(['own_self_deploy']);
      expect(events().map((e) => e['event_id'])).toEqual([
        `self-deploy:${tag}:stuck:`,
        `self-deploy:${tag}:ok:`
      ]);
    });

    it('leaves the stamp alone when the event could not be kept', () => {
      deploy({ tag, phase: 'ok' });
      mkdirSync(join(home, 'own.jsonl'));
      sh(['own_self_deploy']);
      expect(file('deploy-recorded')).toBeNull();
    });

    it('does nothing without a deploy.json', () => {
      sh(['own_self_deploy']);
      expect(file('own.jsonl')).toBeNull();
    });
  });

  describe('own_send', () => {
    const row = (id: string, at: string) => ({
      event_id: id,
      at,
      host: 'nuc',
      kind: 'merge',
      result: 'merged'
    });

    it('trims old rows and bad lines, dedupes, and upserts with ignore', () => {
      put([
        row('old', ago(8)),
        'not json',
        row('b', ago(1)),
        row('a', ago(2)),
        row('b', ago(1))
      ]);
      sh(['own_send']);
      const sent = upsert();
      expect(sent).toMatchObject({
        table: 'own_actions',
        key: 'event_id',
        mode: 'ignore'
      });
      expect(sent?.rows.map((r) => r['event_id']).sort()).toEqual(['a', 'b']);
      expect(
        events()
          .map((e) => e['event_id'])
          .sort()
      ).toEqual(['a', 'b']);
    });

    it('still trims with telemetry off, and sends nothing', () => {
      put([row('old', ago(8)), row('new', ago(1))]);
      sh(['own_send'], { telemetry: false });
      expect(quiet()).toBeNull();
      expect(events().map((e) => e['event_id'])).toEqual(['new']);
    });

    it('sends nothing when every row is old', () => {
      put([row('old', ago(9))]);
      sh(['own_send']);
      expect(quiet()).toBeNull();
      expect(events()).toEqual([]);
    });

    it('sends nothing for an empty file', () => {
      writeFileSync(join(home, 'own.jsonl'), '');
      sh(['own_send']);
      expect(quiet()).toBeNull();
    });

    it('drops rows the table would refuse: bad kind, no result, no host or id', () => {
      const good = row('good', ago(1));
      put([
        good,
        { ...row('kind', ago(1)), kind: 'other' },
        { ...row('empty', ago(1)), result: '' },
        { ...row('noresult', ago(1)), result: undefined },
        { ...row('nohost', ago(1)), host: undefined },
        { ...row('noid', ago(1)), event_id: undefined }
      ]);
      sh(['own_send']);
      expect(upsert()?.rows.map((r) => r['event_id'])).toEqual(['good']);
      expect(events().map((e) => e['event_id'])).toEqual(['good']);
    });
  });
});

describe('run.sh area events', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;

  const sleep = (ms: number) =>
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const file = (name: string) =>
    existsSync(join(home, name))
      ? readFileSync(join(home, name), 'utf8')
      : null;
  const spooled = () =>
    (file('area.jsonl') ?? '')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  const put = (rows: Record<string, unknown>[]) =>
    writeFileSync(
      join(home, 'area.jsonl'),
      rows.map((r) => JSON.stringify(r)).join('\n') + '\n'
    );
  const sh = (body: string[]) =>
    spawnSync(
      'zsh',
      [
        '-c',
        [
          `HOME_DIR="${home}"; AREA="${home}/area.jsonl"; AREA_TICKETS="${home}/area-tickets.json"; check=false`,
          'telemetry_host() { print -r -- nuc; }',
          'telemetry_on() { return 0; }',
          `supabase_upsert() { print -r -- "$1|$2|$3|$4" >> "${home}/upsert"; }`,
          'note() { print -r -- "$*" >> "$HOME_DIR/notes"; }',
          fn('area_event'),
          fn('area_send'),
          fn('area_remember'),
          fn('area_of'),
          ...body
        ].join('\n')
      ],
      { encoding: 'utf8', env: { PATH: process.env['PATH'] ?? '', HOME: home } }
    );
  const upsert = () => {
    for (let i = 0; i < 50 && !existsSync(join(home, 'upsert')); i++)
      sleep(100);
    const line = file('upsert');
    if (line === null) return null;
    const [table, key, rows, mode] = line.trim().split('|');
    return {
      table,
      key,
      mode,
      rows: JSON.parse(rows as string) as Record<string, unknown>[]
    };
  };
  const ago = (days: number) =>
    new Date(Date.now() - days * 86_400_000)
      .toISOString()
      .replace(/\.\d+Z$/, 'Z');
  const row = (id: string, at: string, over: Record<string, unknown> = {}) => ({
    event_id: id,
    at,
    host: 'nuc',
    kind: 'merge',
    areas: ['queue'],
    ticket: 'COD-1',
    pr: 5,
    detail: {},
    ...over
  });

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'area-events-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('keeps only the table columns, with host, time and detail filled in', () => {
    sh([
      `area_event '{"event_id":"e1","kind":"drop","areas":["skills"],"ticket":"COD-1","title":"secret","extra":1}'`
    ]);
    const [ev] = spooled();
    expect(Object.keys(ev ?? {}).sort()).toEqual(
      [
        'areas',
        'at',
        'detail',
        'event_id',
        'host',
        'kind',
        'pr',
        'ticket'
      ].sort()
    );
    expect(ev).toMatchObject({ host: 'nuc', detail: {}, pr: null });
    expect(String(ev?.['at'])).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  describe('area_send', () => {
    it('trims old rows, dedupes, and upserts with ignore', () => {
      put([
        row('old', ago(8)),
        row('b', ago(1)),
        row('a', ago(2)),
        row('b', ago(1))
      ]);
      sh(['area_send']);
      const sent = upsert();
      expect(sent).toMatchObject({
        table: 'area_events',
        key: 'event_id',
        mode: 'ignore'
      });
      expect(sent?.rows.map((r) => r['event_id']).sort()).toEqual(['a', 'b']);
      expect(
        spooled()
          .map((e) => e['event_id'])
          .sort()
      ).toEqual(['a', 'b']);
    });

    it('drops rows the table would refuse: bad kind, bad or empty areas, merge without a pr, no host or id', () => {
      put([
        row('good', ago(1)),
        row('revert-no-pr', ago(1), { kind: 'revert', pr: null }),
        row('kind', ago(1), { kind: 'deploy' }),
        row('area', ago(1), { areas: ['queue', 'nope'] }),
        row('none', ago(1), { areas: [] }),
        row('strpr', ago(1), { pr: '5' }),
        row('nopr', ago(1), { pr: null }),
        row('nohost', ago(1), { host: undefined }),
        row('noid', ago(1), { event_id: undefined })
      ]);
      sh(['area_send']);
      expect(
        upsert()
          ?.rows.map((r) => r['event_id'])
          .sort()
      ).toEqual(['good', 'revert-no-pr']);
    });
  });

  describe('area_of', () => {
    const of = () => sh(['area_of COD-7']).stdout.trim();
    const writeWatch = () =>
      writeFileSync(
        join(home, 'watch.json'),
        JSON.stringify({ 'COD-7': { areas: ['cms'] } })
      );
    const writeMap = () =>
      writeFileSync(
        join(home, 'area-tickets.json'),
        JSON.stringify({ 'COD-7': { pr: 3, areas: ['skills'], at: ago(1) } })
      );

    it('reads the map first, then the watch entry, then other', () => {
      expect(of()).toBe('["other"]');
      writeWatch();
      expect(of()).toBe('["cms"]');
      writeMap();
      expect(of()).toBe('["skills"]');
    });
  });

  describe('area_remember', () => {
    it('stores the ticket and prunes entries older than 90 days', () => {
      writeFileSync(
        join(home, 'area-tickets.json'),
        JSON.stringify({
          'COD-1': { pr: 1, areas: ['cms'], at: ago(91) },
          'COD-2': { pr: 2, areas: ['desk'], at: ago(10) }
        })
      );
      sh([`area_remember COD-7 9 '["queue","skills"]'`]);
      const map = JSON.parse(file('area-tickets.json') ?? '{}');
      expect(Object.keys(map).sort()).toEqual(['COD-2', 'COD-7']);
      expect(map['COD-7']).toMatchObject({ pr: 9, areas: ['queue', 'skills'] });
    });
  });
});

// guard_propose closes the suggestions guard_areas carried out and files the day's proposals
describe('run.sh guard_propose', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;

  const file = (name: string) =>
    existsSync(join(home, name))
      ? readFileSync(join(home, name), 'utf8')
      : null;
  const lines = (name: string) =>
    (file(name) ?? '').split('\n').filter(Boolean);
  const table = (name: string, rows: unknown[]) =>
    writeFileSync(join(home, `sel-${name}`), JSON.stringify(rows));
  const sh = (telemetry = true) =>
    spawnSync(
      'zsh',
      [
        '-c',
        [
          `HOME_DIR="${home}"; LOGS="${home}"; check=false; WATCH_DIR="${fileURLToPath(new URL('../../../agent-queue', import.meta.url))}"`,
          `telemetry_on() { ${telemetry ? 'return 0' : 'return 1'}; }`,
          `supabase_select_checked() { print -r -- "$1" >> "${home}/reads"; [[ -e "${home}/fail-$1" ]] && return 1; cat "${home}/sel-$1"; }`,
          `supabase_patch() { print -r -- "$1|$2|$3" >> "${home}/patches"; if [[ -e "${home}/nomatch" ]]; then print -r -- '[]'; else print -r -- '[{}]'; fi }`,
          `supabase_insert_checked() { [[ -e "${home}/fail-insert" ]] && return 1; print -r -- "$1|$2" >> "${home}/inserts"; }`,
          `notice() { print -r -- "$*" >> "${home}/notices"; }`,
          `note() { print -r -- "$*" >> "${home}/notes"; }`,
          fn('watch'),
          fn('guard_propose'),
          'guard_propose'
        ].join('\n')
      ],
      { encoding: 'utf8', env: { PATH: process.env['PATH'] ?? '', HOME: home } }
    );
  const rec = (area: string, over: Record<string, unknown> = {}) => ({
    area,
    merged: 0,
    reverts: 0,
    health_failed: 0,
    reopened: 0,
    ...over
  });
  const stamp = () => file('guard-proposed-at');
  const stale = () =>
    writeFileSync(
      join(home, 'guard-proposed-at'),
      String(Math.floor(Date.now() / 1000) - 90000)
    );

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'guard-propose-'));
    table('guard_record', [rec('queue', { merged: 4, reverts: 1 })]);
    table('guard_areas', []);
    table('guard_suggestions', []);
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('does nothing within 24 hours of the last run', () => {
    writeFileSync(
      join(home, 'guard-proposed-at'),
      String(Math.floor(Date.now() / 1000) - 3600)
    );
    sh();
    expect(file('reads')).toBeNull();
    expect(file('inserts')).toBeNull();
  });

  it('does nothing without telemetry', () => {
    sh(false);
    expect(file('reads')).toBeNull();
    expect(stamp()).toBeNull();
  });

  it('files the proposal, notices it and stamps', () => {
    stale();
    sh();
    const [ins] = lines('inserts');
    const [t, body] = (ins ?? '').split('|');
    expect(t).toBe('guard_suggestions');
    expect(JSON.parse(body ?? '[]')).toEqual([
      expect.objectContaining({ area: 'queue', level: 'hold' })
    ]);
    expect(lines('notices')).toEqual([
      'action guard guard: tighten queue to hold: 1 revert, 0 failed health checks in 30 days'
    ]);
    expect(file('notes')).toContain('guard: tighten queue to hold');
    expect(Number(stamp())).toBeGreaterThan(Date.now() / 1000 - 60);
  });

  it('a failed read backs off to about an hour', () => {
    stale();
    writeFileSync(join(home, 'fail-guard_areas'), '');
    sh();
    expect(file('notes')).toContain('warn: guard:');
    expect(file('inserts')).toBeNull();
    // retries when the stamp is 24 hours old: about 1 hour from now
    const retryIn = Number(stamp()) + 86400 - Date.now() / 1000;
    expect(retryIn).toBeGreaterThan(3500);
    expect(retryIn).toBeLessThanOrEqual(3600);
  });

  it('closes the suggestions guard_areas has carried out', () => {
    stale();
    table('guard_record', []);
    table('guard_areas', [
      {
        area: 'queue',
        level: 'hold',
        actor: 'h',
        at: '2026-12-02T08:00:00.5+00:00'
      }
    ]);
    table('guard_suggestions', [
      {
        id: 7,
        at: '2026-12-01T10:00:00.123456+00:00',
        area: 'queue',
        level: 'hold',
        declined_at: null,
        accepted_at: null
      }
    ]);
    sh();
    expect(lines('patches')).toEqual([
      'guard_suggestions|id=eq.7&accepted_at=is.null&declined_at=is.null|{"accepted_at":"2026-12-02T08:00:00.5+00:00"}'
    ]);
    expect(file('inserts')).toBeNull();
  });

  describe('an area at the suggested level', () => {
    // queue is at self-merge, so the open self-merge suggestion is closed and the revert proposes hold
    const open = () =>
      table('guard_suggestions', [
        {
          id: 7,
          at: '2026-12-01T10:00:00.123456+00:00',
          area: 'queue',
          level: 'self-merge',
          declined_at: null,
          accepted_at: null
        }
      ]);

    it('closes the suggestion, which then no longer blocks a proposal', () => {
      stale();
      open();
      sh();
      expect(lines('patches')).toHaveLength(1);
      expect(lines('patches')[0]).toMatch(
        /^guard_suggestions\|id=eq\.7&accepted_at=is\.null&declined_at=is\.null\|\{"accepted_at":"/
      );
      expect(lines('inserts')).toHaveLength(1);
    });

    it('a patch that matched no row is not closed and still blocks', () => {
      stale();
      open();
      writeFileSync(join(home, 'nomatch'), '');
      sh();
      expect(file('notes')).toContain('warn: guard: suggestion 7 not closed');
      expect(file('inserts')).toBeNull();
    });
  });

  it('a failed insert warns and still stamps', () => {
    stale();
    writeFileSync(join(home, 'fail-insert'), '');
    sh();
    expect(file('notes')).toContain('warn: guard: suggestions not saved');
    expect(file('notices')).toBeNull();
    expect(Number(stamp())).toBeGreaterThan(Date.now() / 1000 - 60);
  });
});

// The review lists what the queue did on its own, read by code and passed to review-check
describe('run.sh review own list', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  const WATCH_DIR = fileURLToPath(
    new URL('../../../agent-queue', import.meta.url)
  );
  let home: string;
  const file = (name: string) =>
    existsSync(join(home, name))
      ? readFileSync(join(home, name), 'utf8')
      : null;

  // The two reads are stubbed: a file per table holds the answer, a `fail-<table>` file a failed read;
  // each call's table and query are logged
  const sh = (body: string[], env: Record<string, string> = {}) =>
    spawnSync(
      'zsh',
      [
        '-c',
        [
          `HOME_DIR="${home}"; WATCH_DIR="${WATCH_DIR}"; LOGS="${home}"`,
          'supabase_select_checked() {',
          '  print -r -- "$1 $2" >> "$HOME_DIR/selects"',
          '  [[ -e "$HOME_DIR/fail-$1" ]] && return 1',
          '  if [[ -e "$HOME_DIR/rows-$1" ]]; then cat "$HOME_DIR/rows-$1"; else print -r -- "[]"; fi',
          '}',
          'note() { print -r -- "$*" >> "$HOME_DIR/notes"; }',
          'watch() { jq -L "$WATCH_DIR" "$@"; }',
          'watch_err() { :; }',
          'notice() { print -r -- "$*" >> "$HOME_DIR/noticed"; }',
          fn('own_read'),
          fn('review_notice'),
          ...body
        ].join('\n')
      ],
      {
        encoding: 'utf8',
        env: { PATH: process.env['PATH'] ?? '', HOME: home, ...env }
      }
    );
  const put = (name: string, rows: unknown) =>
    writeFileSync(join(home, name), JSON.stringify(rows));
  const out = () =>
    JSON.parse(file('own.json') ?? 'null') as {
      since: string;
      until: string;
      items: Record<string, unknown>[];
    };
  const selects = () => (file('selects') ?? '').trim().split('\n');
  const action = (id: string, at: string, received: string) => ({
    event_id: id,
    at,
    received_at: received,
    host: 'nuc',
    kind: 'merge',
    ticket: 'COD-1',
    pr: 5,
    title: 't',
    target: null,
    result: 'merged',
    reason: null
  });

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'own-read-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  describe('own_read', () => {
    it('starts about 24 hours ago on the first review', () => {
      const r = sh([`own_read "$HOME_DIR/own.json"`]);
      expect(r.status).toBe(0);
      const since = Date.parse(out().since);
      expect(Math.abs(Date.now() - 86_400_000 - since)).toBeLessThan(120_000);
      expect(out().until).toBe(out().since);
      expect(out().items).toEqual([]);
      expect(selects()[0]).toBe(
        'reviews own=not.is.null&select=own&order=at.desc&limit=1'
      );
    });

    it('starts at the previous own.until, with + encoded in the query', () => {
      put('rows-reviews', [
        { own: { since: 'x', until: '2026-11-19T08:00:00.123456+00:00' } }
      ]);
      const r = sh([`own_read "$HOME_DIR/own.json"`]);
      expect(r.status).toBe(0);
      expect(out().since).toBe('2026-11-19T08:00:00.123456+00:00');
      expect(selects()[1]).toBe(
        'own_actions received_at=gt.2026-11-19T08:00:00.123456%2B00:00&order=received_at.asc&limit=1000'
      );
    });

    it('ends at the newest received_at and sorts the items by at', () => {
      put('rows-reviews', [{ own: { until: '2026-11-19T08:00:00Z' } }]);
      put('rows-own_actions', [
        action('b', '2026-11-20T06:00:00Z', '2026-11-20T09:00:00Z'),
        action('a', '2026-11-19T09:00:00Z', '2026-11-20T10:30:00Z'),
        action('c', '2026-11-19T12:00:00Z', '2026-11-20T08:00:00Z')
      ]);
      sh([`own_read "$HOME_DIR/own.json"`]);
      const own = out();
      expect(own.until).toBe('2026-11-20T10:30:00Z');
      expect(own.items.map((i) => i['at'])).toEqual([
        '2026-11-19T09:00:00Z',
        '2026-11-19T12:00:00Z',
        '2026-11-20T06:00:00Z'
      ]);
      // Only what a review lists: no host, event id or received_at
      expect(Object.keys(own.items[0] ?? {}).sort()).toEqual(
        [
          'at',
          'kind',
          'pr',
          'reason',
          'result',
          'target',
          'ticket',
          'title'
        ].sort()
      );
    });

    it('ends at since when there are no rows', () => {
      put('rows-reviews', [{ own: { until: '2026-11-19T08:00:00Z' } }]);
      sh([`own_read "$HOME_DIR/own.json"`]);
      expect(out()).toEqual({
        since: '2026-11-19T08:00:00Z',
        until: '2026-11-19T08:00:00Z',
        items: []
      });
    });

    it.each(['reviews', 'own_actions'])(
      'returns 1 and writes no file when the %s read failed',
      (table) => {
        writeFileSync(join(home, `fail-${table}`), '');
        const r = sh([`own_read "$HOME_DIR/own.json"; print -r -- "rc=$?"`]);
        expect(r.stdout.trim()).toBe('rc=1');
        expect(file('own.json')).toBeNull();
      }
    );
  });

  describe('review_notice', () => {
    const row = JSON.stringify({
      own: {
        since: '2026-11-19T08:00:00Z',
        until: '2026-11-20T08:00:00Z',
        items: []
      }
    });

    it('sends the jq message as an action notice from review', () => {
      sh([`review_notice '${row}'`], {
        AGENT_DESK_URL: 'https://desk.example.com'
      });
      expect(file('noticed')?.trim()).toBe(
        'action review Nothing on its own since 19 Nov. See https://desk.example.com'
      );
      expect(file('notes')).toContain('review: notice: Nothing on its own');
    });

    it('says "See the desk." without a desk url', () => {
      sh([`review_notice '${row}'`]);
      expect(file('noticed')?.trim()).toBe(
        'action review Nothing on its own since 19 Nov. See the desk.'
      );
    });

    it('notes a warning and sends nothing when jq fails', () => {
      const r = sh([`review_notice 'not json'; print -r -- "rc=$?"`]);
      expect(r.stdout.trim()).toBe('rc=0');
      expect(file('noticed')).toBeNull();
      expect(file('notes')).toContain('warn: review: no daily notice');
    });
  });

  describe('review_run', () => {
    const body = SCRIPT.slice(SCRIPT.indexOf('review_run() {'));
    const before = (a: string, b: string) => {
      expect(body.indexOf(a)).toBeGreaterThan(-1);
      expect(body.indexOf(b)).toBeGreaterThan(-1);
      expect(body.indexOf(a)).toBeLessThan(body.indexOf(b));
    };

    it('reads the own list before the check, and passes --own only when it read one', () => {
      before('own_read "$own_file"', 'agent review-check');
      expect(body).toContain('own_args=(--own "$own_file")');
      expect(body).toContain('"${own_args[@]}"');
      expect(body).not.toContain('${own_file:+');
      expect(body).toContain('[[ -n "$out_json" ]] && row="$(jq -ce');
      expect(body).toContain(
        'own_file=""; note "warn: review: own_actions not read"'
      );
    });

    it('sends the notice after the row is stored', () => {
      before('supabase_insert_checked reviews "$row"', 'review_notice "$row"');
      before('review_notice "$row"', 'record nothing "" "review: $n action(s)');
    });

    it('lets AGENT_DESK_URL through unexported, like the desk variables', () => {
      expect(SCRIPT).toContain('unexported_env AGENT_DESK_URL');
    });
  });
});

// The queue reads its state from the telemetry tables; Linear documents are no longer written
describe('run.sh without Linear documents', () => {
  const code = SCRIPT.split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');
  const exit = SCRIPT.slice(SCRIPT.indexOf('on_exit() {'));
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';

  it('sends no document mutation or query', () => {
    expect(code).not.toContain('documentCreate');
    expect(code).not.toContain('documentUpdate');
    expect(code).not.toContain('documents(');
    expect(code).not.toMatch(/_TITLE=|publish_(doc|runs|usage|activity)/);
  });

  const gql = (name: string) =>
    code.match(
      new RegExp(
        `read -r -d '' ${name} <<'GQL' \\|\\| true\\n([\\s\\S]*?)\\nGQL\\n`
      )
    )?.[1];

  // The scheduler's Linear writes: the watch relabels a ticket whose PR merged outside review,
  // a parent whose agent split finished is closed with a comment, a split's next part is labelled
  // agent:ready with a comment, the apply list ticks its items in the PR-ready comment, and a drop
  // strikes an item there, answers a reply and clears agent:review. Nothing else. The last mutation
  // is GitHub's, the desk's merge (ENQUEUE).
  it('holds exactly nine Linear mutations, each in its named query', () => {
    expect(code.match(/mutation\b/gi)).toHaveLength(9);
    expect(gql('COMMENT_UPDATE')).toMatch(/^mutation\(/);
    expect(gql('COMMENT_UPDATE')).toContain('commentUpdate(');
    expect(code.match(/commentUpdate\b/g)).toHaveLength(3);
    expect(gql('UNLABEL')).toMatch(/^mutation\(/);
    expect(gql('UNLABEL')).toContain(
      'issueUpdate(id: $id, input: { removedLabelIds: $remove })'
    );
    expect(gql('DROP_REPLY')).toMatch(/^mutation\(/);
    expect(gql('DROP_REPLY')).toContain('commentCreate(');
    expect(gql('DROP_REPLY')).toContain('parentId: $parent');
    expect(gql('ENQUEUE')).toMatch(/^mutation\([\s\S]*enqueuePullRequest\(/);
    expect(code.match(/"\$ENQUEUE"/g)).toHaveLength(1);
    expect(gql('RELABEL')).toMatch(/^mutation\(/);
    expect(gql('RELABEL')).toContain('issueUpdate(');
    expect(gql('CLOSE_PARENT')).toMatch(/^mutation\(/);
    expect(gql('CLOSE_PARENT')).toContain(
      'issueUpdate(id: $id, input: { stateId: $state })'
    );
    expect(gql('CLOSE_COMMENT')).toMatch(/^mutation\(/);
    expect(gql('CLOSE_COMMENT')).toContain('commentCreate(');
    // Each in its mutation and in the check of its answer
    expect(gql('LABEL_PART')).toMatch(/^mutation\(/);
    expect(gql('LABEL_PART')).toContain('addedLabelIds: [$label]');
    expect(code.match(/issueUpdate\b/g)).toHaveLength(11);
    expect(code.match(/commentCreate\b/g)).toHaveLength(9);
  });

  it.each([
    ['RELABEL', 'relabel_merged'],
    ['CLOSE_PARENT', 'close_parents'],
    ['LABEL_PART', 'label_parts'],
    ['PROMOTE_SWAP', 'promote_plans']
  ])('uses "$%s" only inside %s', (name, owner) => {
    const body = fn(owner);
    expect(body).toContain(`linear "$${name}" "$vars"`);
    expect(code.split(`"$${name}"`)).toHaveLength(2);
    expect(code.replace(body, '')).not.toContain(`$${name}`);
  });

  // drop_write holds comments, which `code` leaves out, so only the count is compared
  it('uses "$UNLABEL" only inside drop_write and clear_labels', () => {
    expect(fn('drop_write')).toContain('linear "$UNLABEL" "$vars"');
    expect(fn('clear_labels')).toContain('linear "$UNLABEL" "$vars"');
    expect(code.split('"$UNLABEL"')).toHaveLength(3);
  });

  it('uses "$COMMENT_UPDATE" only inside apply_tick and drop_write', () => {
    expect(fn('apply_tick')).toContain('linear "$COMMENT_UPDATE" "$vars"');
    expect(fn('drop_write')).toContain('linear "$COMMENT_UPDATE" "$edit"');
    expect(code.split('"$COMMENT_UPDATE"')).toHaveLength(3);
  });

  it('uses "$DROP_REPLY" only inside drop_answer', () => {
    expect(fn('drop_answer')).toContain('linear "$DROP_REPLY"');
    expect(code.split('"$DROP_REPLY"')).toHaveLength(2);
  });

  it('runs drop_pass at the end of watch_prs, after the state is saved', () => {
    expect(fn('watch_prs')).toMatch(/\n {2}drop_pass "\$nodes"\n/);
    expect(code.match(/\bdrop_pass "/g)).toHaveLength(1);
  });

  it('uses "$CLOSE_COMMENT" only inside close_parents, clear_labels, label_parts and promote_plans', () => {
    const owners = [
      'close_parents',
      'clear_labels',
      'label_parts',
      'promote_plans'
    ];
    for (const owner of owners) {
      expect(fn(owner)).toContain('linear "$CLOSE_COMMENT" "$vars"');
    }
    expect(code.split('"$CLOSE_COMMENT"')).toHaveLength(7);
    // `code` has no comment lines, so the owners are compared without theirs
    const bare = (text: string) =>
      text
        .split('\n')
        .filter((line) => !line.trim().startsWith('#'))
        .join('\n');
    expect(
      owners.reduce((rest, owner) => rest.replace(bare(fn(owner)), ''), code)
    ).not.toContain('$CLOSE_COMMENT');
  });

  it('closes parents, clears labels then labels parts after the watches, never on --check', () => {
    expect(code).toMatch(
      /if ! \$check; then\n {2}watched=true\n {2}err="\$\(watch_prs\)"[^\n]*\n {2}apply_lists\n {2}err="\$\(watch_renovate\)"[^\n]*\n {2}err="\$\(close_parents\)"[^\n]*\n {2}err="\$\(clear_labels "\$watched"\)" \|\| \{[^\n]*\n {2}err="\$\(label_parts\)" \|\| \{[^\n]*\n {2}err="\$\(promote_plans\)" \|\| \{/
    );
  });

  it('watches the three agent labels', () => {
    const watched = code.match(
      /read -r -d '' WATCHED <<'GQL' \|\| true\n([\s\S]*?)\nGQL\n/
    )?.[1];
    expect(watched).toContain(
      'labels: { some: { name: { in: ["agent:working", "agent:needs-input", "agent:review"] } } }'
    );
    expect(watched).toContain('id');
    expect(watched).toContain('description');
    expect(watched).toContain('labels { nodes { id name } }');
    // is_agent tells the agent's comments by their author
    // and the apply list ticks its items in the comment by id
    // and a drop: reply names the thread it answers; the drop needs the ticket's state
    expect(watched).toContain(
      'nodes { id body createdAt user { id app } parent { id } }'
    );
    expect(watched).toContain('state { type }');
    expect(watched).toContain('after: $after');
    expect(watched).toContain('pageInfo { hasNextPage endCursor }');
    expect(watched).not.toContain('issueLabels(');
    const labels = code.match(
      /read -r -d '' WATCH_LABELS <<'GQL' \|\| true\n([\s\S]*?)\nGQL\n/
    )?.[1];
    expect(labels).toContain('issueLabels(');
  });

  it('keeps lib.sh free of mutations', () => {
    const lib = readFileSync(
      fileURLToPath(new URL('../../../agent-queue/lib.sh', import.meta.url)),
      'utf8'
    )
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');
    expect(lib).not.toMatch(/mutation/i);
  });

  it('stores relabelled only after the relabel write succeeded', () => {
    expect(code.match(/\.entry\.relabelled = true/g)).toHaveLength(1);
    expect(code).toMatch(
      /relabel_merged "\$node" [^\n]*"\$review" &&\n\s*out="\$\(jq -c '\.entry\.relabelled = true' <<<"\$out"\)"/
    );
  });

  it('upserts activity rows from cdwr agent activity, gated on telemetry_on', () => {
    const activity = fn('record_activity');
    expect(activity).toContain(
      'node tools/cdwr/bin/cdwr.mjs agent activity --runs "$RUNS" --json'
    );
    expect(activity).toContain(
      'supabase_upsert activity event_id "$rows_json" merge'
    );
    expect(activity).toMatch(
      /\{\n {2}\$check && return 0\n {2}telemetry_on \|\| return 0\n/
    );
  });

  it('keeps the last 20 runs and caches the attended line and queue view', () => {
    const keep = fn('keep_state');
    expect(keep).toContain('$check && return 0');
    expect(keep).toContain('tail -n 20 "$RUNS" > "$RUNS.tmp"');
    expect(keep).toContain('> "$HOME_DIR/attended-line"');
    expect(keep).toContain('> "$HOME_DIR/queue-view.json"');
  });

  it('keeps state before the queue state reads it back', () => {
    expect(exit.indexOf('  keep_state')).toBeGreaterThan(-1);
    expect(exit.indexOf('  keep_state')).toBeLessThan(
      exit.indexOf('  record_queue_state')
    );
    const state = fn('record_queue_state');
    expect(state).toContain(
      '$(cat "$HOME_DIR/attended-line" 2>/dev/null || cat "$HOME_DIR/attended-published" 2>/dev/null)'
    );
    expect(state).toContain('$(cat "$HOME_DIR/queue-view.json" 2>/dev/null)');
  });

  it('gives the suggest session the runs file and no document tools', () => {
    expect(code).toContain(
      '/suggest-improvement focus=$focus memory=${MEMORY_DIR:-none} runs=$RUNS'
    );
    expect(code).not.toContain('__list_documents');
    expect(code).not.toContain('__get_document');
  });
});

describe('run.sh Linear tools', () => {
  const code = SCRIPT.split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');

  it('gives the plan, suggest, devlog and triage claude runs the Linear MCP flags', () => {
    expect(
      code.match(/--model opus "\$\{LINEAR_MCP_ARGS\[@\]\}"/g)
    ).toHaveLength(4);
  });

  it('takes the tool prefix from lib.sh, never hardcoded', () => {
    expect(code).not.toMatch(/\bL=mcp__claude_ai_Linear/);
    expect(code).toContain('linear_mcp "$HOME_DIR"');
  });

  it('starts nothing without Linear tools', () => {
    expect(code.indexOf('linear_ok || exit 0')).toBeGreaterThan(0);
    expect(code.indexOf('linear_ok || exit 0')).toBeLessThan(
      code.indexOf('to_main planning')
    );
    expect(code.indexOf('linear_ok || {')).toBeLessThan(
      code.indexOf('to_main suggesting')
    );
    expect(code).toContain('record "no Linear tools"');
    expect(code).toContain('linear_gate "$HOME_DIR"');
  });

  // A launched session without Linear tools could only fail and count as a miss
  it('launches no session without Linear tools', () => {
    expect(code).toContain(
      'if [[ "$action" == launch ]] && ! linear_ok; then return 0; fi'
    );
  });

  it('reports the state on --check', () => {
    // One form or the other: `${why:-…}` would repeat the reason after the missing form
    expect(code).toContain('print -r -- "linear: missing ($why)"');
    expect(code).toContain('print -r -- "linear: ok ($LINEAR_MCP$via)"');
    // `via` names the proxy only in key mode with the proxy set
    expect(code).toContain(
      '[[ "$LINEAR_MCP" == key && -n "$LINEAR_PROXY_URL" ]] && via=" via proxy"'
    );
    expect(code).not.toMatch(/linear: [^\n]*\$\{why:-/);
  });

  // Every Linear tool a run.sh launch allows is on the list the container's proxy lets through
  it('allows only Linear tools that linear-tools.txt lists', () => {
    const listed = readFileSync(
      fileURLToPath(
        new URL('../../../agent-queue/linear-tools.txt', import.meta.url)
      ),
      'utf8'
    )
      .split('\n')
      .map((line) => line.replace(/#.*/, '').trim())
      .filter(Boolean);
    const used = [...code.matchAll(/"\$L"__(\w+)/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((name) => !listed.includes(name ?? ''))).toEqual([]);
  });
});

const execAsync = promisify(execFile);

describe('run.sh telemetry', () => {
  const exit = SCRIPT.slice(SCRIPT.indexOf('on_exit() {'));

  it('sources telemetry.sh and searches its env from the checkout', () => {
    expect(SCRIPT).toContain('source "${0:A:h}/telemetry.sh"');
    expect(SCRIPT).toContain('telemetry_env_search "$REPO"');
  });

  // A Mac without the scheduler reads the NUC's watch from queue_state; --check says which
  it('takes the watch state from watch_state and reports its source on --check', () => {
    const attended = SCRIPT.slice(SCRIPT.indexOf('\nattended() {'));
    expect(attended).toContain(
      'watch_state "$HOME_DIR/watch.json"\n  state="$WATCH_STATE"'
    );
    expect(attended.indexOf('watch_state "$HOME_DIR/watch.json"')).toBeLessThan(
      attended.indexOf('resp="$(attended_read)"')
    );
    expect(SCRIPT).not.toContain('$(watch_state');
    expect(SCRIPT).not.toContain(
      '"$HOME_DIR/watch.json" 2>/dev/null || print \'{}\')"'
    );
    expect(attended).toContain('print -r -- "watch-source: $WATCH_SOURCE"');
    expect(attended).toContain('print -r -- "watch-state: $state"');
    // Printed before the Linear read, so a Linear failure still reports the source
    expect(
      attended.indexOf('print -r -- "watch-source: $WATCH_SOURCE"')
    ).toBeLessThan(attended.indexOf('resp="$(attended_read)"'));
  });

  it('sends one runs row on exit, detached, never on --check', () => {
    expect(exit).toContain('  record_run "$st"');
    expect(SCRIPT).toMatch(/^record_run\(\) \{\n {2}\$check && return 0/m);
    expect(SCRIPT).toMatch(/\( telemetry_run "\$RUN_STARTED" [^)]*\) &!/s);
  });

  it('sends the queue state on exit, detached, never on --check', () => {
    expect(exit).toContain('  record_queue_state\n');
    expect(SCRIPT).toMatch(
      /^record_queue_state\(\) \{\n {2}\$check && return 0\n {2}telemetry_on \|\| return 0/m
    );
    expect(SCRIPT).toMatch(/\( telemetry_queue_state "\$last" [^)]*\) &!/s);
    expect(SCRIPT).toMatch(
      /telemetry_queue_state [^)]*"\$watch" "\$renovate" "\$devlog" "\$review" "\$deploy" "\$notify" "\$devlog_next" \) &!/s
    );
    expect(SCRIPT).toContain(
      'notify="$("$HOME_DIR/notify.sh" --dial 2>/dev/null)"'
    );
    expect(SCRIPT).toContain(
      'deploy="$(cat "$HOME_DIR/deploy.json" 2>/dev/null)"'
    );
    expect(SCRIPT).toContain(
      'watch="$(cat "$HOME_DIR/watch.json" 2>/dev/null)"'
    );
    expect(SCRIPT).toContain(
      'renovate="$(cat "$HOME_DIR/renovate.json" 2>/dev/null)"'
    );
  });

  describe('notify dial in the queue state', () => {
    let home: string;
    beforeEach(() => {
      home = mkdtempSync(join(tmpdir(), 'queue-state-'));
    });
    afterEach(() => rmSync(home, { recursive: true, force: true }));

    const record = (dial: string | null) => {
      if (dial !== null) {
        writeFileSync(
          join(home, 'notify.sh'),
          `#!/bin/sh\n[ "$1" = "--dial" ] && echo '${dial}'\n`
        );
        chmodSync(join(home, 'notify.sh'), 0o755);
      }
      const fn = SCRIPT.match(
        /^record_queue_state\(\) \{\n[\s\S]*?\n\}\n/m
      )?.[0];
      const script = [
        `HOME_DIR="${home}"; check=false; last_outcome=idle; launch_note=""; paused=false`,
        'telemetry_on() { return 0; }',
        'queue_job_line() { :; }',
        'devlog_next() { print \'{"state":"off"}\'; }',
        `telemetry_queue_state() { print -r -- "$#|\${11}|\${12}" > "${home}/state"; }`,
        fn ?? '',
        'record_queue_state',
        'sleep 0.5'
      ].join('\n');
      spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
      return existsSync(join(home, 'state'))
        ? readFileSync(join(home, 'state'), 'utf8').trim()
        : null;
    };

    it('passes the dial as the 11th argument', () => {
      const dial = '{"level":"action","muteUntil":null}';
      expect(record(dial)).toBe(`12|${dial}|{"state":"off"}`);
    });

    it('passes the devlog gate answer as the 12th argument', () => {
      expect(record(null)?.split('|')[2]).toBe('{"state":"off"}');
    });

    it('passes an empty 11th argument without an executable notify.sh', () => {
      expect(record(null)).toBe('12||{"state":"off"}');
    });
  });

  // A refused launch shows on the desk and in `cdwr agent status`, not only in the log
  it('names a refused launch in the queue state', () => {
    expect(SCRIPT).toMatch(/^launch_note=""$/m);
    expect(SCRIPT).toContain(`launch_note="$(jq -r '.reason' <<<"$decision")"`);
    expect(SCRIPT).toContain(
      `last="$(date '+%F %H:%M') · $last_outcome\${launch_note:+ · no launch: $launch_note}"`
    );
  });

  // A day that sums below zero (a settle after midnight, a correction) is no unreadable ledger
  it('clamps a negative spend day to 0 and passes an unreadable ledger as null', () => {
    expect(SCRIPT).toContain('if [[ "$spent" == (|-)<->(|.<->) ]]; then');
    expect(SCRIPT).toContain('[[ "$spent" != -* ]] || spent=0');
    expect(SCRIPT).toMatch(/^ {6}spent=null$/m);
    expect(SCRIPT).toContain('spent="$(spent_today)"');
    expect(SCRIPT).toContain(
      '[[ "$spent" == null ]] && note "warn: implement-spend.jsonl unreadable; no launch today"'
    );
    expect(SCRIPT).not.toContain('spent=1000000');
  });

  it('records the outcome apart from its ticket and detail', () => {
    expect(SCRIPT).toContain(
      'outcome_name="$1" outcome_ticket="${2:-}" outcome_detail="${3:-}"'
    );
    expect(SCRIPT).toContain('run_kind=suggest');
  });

  it('upserts the activity rows by event id, merging edits, and records usage detached', () => {
    expect(SCRIPT).toContain(
      'supabase_upsert activity event_id "$rows_json" merge'
    );
    expect(SCRIPT).toContain('agent usage-record --kind "$kind" --yes --json');
    // Hour rows every run; day rows too once the hourly stamp is older than an hour
    expect(SCRIPT).toContain('kind=hour');
    expect(SCRIPT).toMatch(
      /> 3600 \)\); then\n\s+kind=both\n\s+date \+%s > "\$stamp"/
    );
    expect(exit.indexOf('  record_usage')).toBeGreaterThan(-1);
    expect(exit.indexOf('  record_usage')).toBeLessThan(
      exit.indexOf('  record_activity')
    );
  });
});

describe('run.sh Sentry check-ins', () => {
  it('sources checkin.sh from its own directory', () => {
    expect(SCRIPT).toContain('source "${0:A:h}/checkin.sh"');
  });

  it('publishes and checks in once when paused, without the lock, before the key checks, and not on --check', () => {
    const paused = SCRIPT.slice(
      SCRIPT.indexOf('if $paused; then\n  last_outcome=paused')
    );
    expect(paused).toMatch(
      /^if \$paused; then\n {2}last_outcome=paused\n {2}job_state\n {2}record_queue_state\n {2}checkin ok\n {2}exit 0\nfi\n/
    );
    expect(SCRIPT).toContain(
      'if [[ -e "$HOME_DIR/paused" ]] && ! $check; then paused=true; fi'
    );
    expect(SCRIPT).toContain('if ! $paused; then\n  if ! take_run_lock $$');
    const at = SCRIPT.indexOf('if $paused; then\n  last_outcome=paused');
    expect(at).toBeGreaterThan(SCRIPT.indexOf('take_run_lock $$'));
    expect(at).toBeLessThan(SCRIPT.indexOf('linear_auth || {'));
    expect(at).toBeLessThan(SCRIPT.indexOf('if offline; then'));
    expect(SCRIPT).toContain('$check || CHECKIN_ID="$(checkin in_progress)"');
    expect(SCRIPT).toContain('if ! $check; then');
  });

  it('opens after the lock and closes by exit status in on_exit', () => {
    const lock = SCRIPT.indexOf('take_run_lock $$');
    expect(SCRIPT.indexOf('checkin in_progress')).toBeGreaterThan(lock);
    const exit = SCRIPT.slice(SCRIPT.indexOf('on_exit() {'));
    expect(exit).toContain('checkin ok "$CHECKIN_ID"');
    expect(exit).toContain('checkin error "$CHECKIN_ID"');
  });
});

describe('run.sh GitHub identity', () => {
  const APP_SH = fileURLToPath(
    new URL('../../../agent-queue/github-app.sh', import.meta.url)
  );
  requireTools('zsh');
  const hasOpenssl = spawnSync('openssl', ['version']).status === 0;
  const WAITS_SH = fileURLToPath(
    new URL('../../../agent-queue/waits.sh', import.meta.url)
  );
  const TOKEN = `ghs_${'A1_'.repeat(20)}`;

  // The reads and the parked waits each run in a command substitution, so the token stays there
  it('takes the identity inside the watch and the parked waits only', () => {
    expect(SCRIPT).toContain('source "${0:A:h}/github-app.sh"');
    const watch = SCRIPT.slice(
      SCRIPT.indexOf('watch_prs() {'),
      SCRIPT.indexOf('# One fetch per run')
    );
    expect(watch).toContain('gh_identity_or_note');
    expect(SCRIPT).toContain(
      'waits="$(gh_identity || true; parked_waits <<<"$resp")"'
    );
    // watch_prs and watch_renovate, each inside a command substitution of its caller
    expect(SCRIPT.match(/^ *gh_identity_or_note$/gm)).toHaveLength(2);
  });

  it('reads through gh_read', () => {
    expect(SCRIPT).toContain('gh_read gh pr list');
    expect(SCRIPT).toContain('gh_read gh api graphql -f query="$PR_QUERY"');
  });

  describe('gh_read', () => {
    it('retries once as the signed-in user and notes the fallback once per run', () => {
      const dir = mkdtempSync(join(tmpdir(), 'run-sh-ghread-'));
      try {
        const notes = join(dir, 'notes');
        const body = [
          `source "${WAITS_SH}"`,
          `LOGS="${dir}"`,
          `note() { print -r -- "$*" >> "${notes}"; }`,
          'gh() { [[ -n "${GH_TOKEN:-}" ]] && return 1; print -r -- "read as user"; }',
          'export GH_TOKEN=ghs_x GITHUB_TOKEN=ghs_x',
          'print -r -- "$(gh_read gh pr list)"',
          'print -r -- "$(gh_read gh api graphql)"',
          'print -r -- "token after: $GH_TOKEN"'
        ].join('\n');
        const result = spawnSync('zsh', ['-c', body], {
          encoding: 'utf8',
          env: { PATH: process.env['PATH'] ?? '', HOME: dir }
        });
        expect(result.stdout.trim().split('\n')).toEqual([
          'read as user',
          'read as user',
          'token after: ghs_x'
        ]);
        expect(readFileSync(notes, 'utf8').trim().split('\n')).toEqual([
          'warn: GitHub read fell back to the signed-in user'
        ]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('does not retry without a token', () => {
      const body = [
        `source "${WAITS_SH}"`,
        'gh() { print -r -- called >&2; return 1; }',
        'unset GH_TOKEN',
        'gh_read gh pr list; print -r -- "rc=$?"'
      ].join('\n');
      const result = spawnSync('zsh', ['-c', body], {
        encoding: 'utf8',
        env: { PATH: process.env['PATH'] ?? '' }
      });
      expect(result.stdout).toContain('rc=1');
      expect(result.stderr.match(/called/g)).toHaveLength(1);
    });
  });

  describe.skipIf(!hasOpenssl)('run', () => {
    let dir: string;
    let key: string;
    let server: Server;
    let api: string;

    // The functions as written in run.sh, from the reason variable to the end of the second one
    const functions = (): string => {
      const start = SCRIPT.indexOf('gh_reason=""');
      const second = SCRIPT.indexOf('gh_identity_or_note() {');
      return SCRIPT.slice(start, SCRIPT.indexOf('\n}\n', second) + 3);
    };

    // A repo with tools/cdwr/.env; `app` leaves the App variables out when false
    const exec = async (
      app: boolean
    ): Promise<{ stdout: string; notes: string }> => {
      const repo = mkdtempSync(join(dir, 'repo-'));
      const logs = join(repo, 'logs');
      mkdirSync(join(repo, 'tools', 'cdwr'), { recursive: true });
      mkdirSync(logs);
      if (app) {
        writeFileSync(
          join(repo, 'tools', 'cdwr', '.env'),
          `AGENT_GITHUB_APP_ID=1\nAGENT_GITHUB_APP_INSTALLATION_ID=2\nAGENT_GITHUB_APP_KEY_PATH=${key}\n`
        );
      }
      const notes = join(repo, 'notes');
      const body = [
        `source "${APP_SH}"`,
        `REPO="${repo}"; LOGS="${logs}"; check=false`,
        `note() { print -r -- "$*" >> "${notes}"; }`,
        functions(),
        'gh() { print -r -- "gh sees ${GH_TOKEN:-nothing}"; }',
        'print -r -- "$(gh_identity_or_note; gh)"',
        'print -r -- "outside sees ${GH_TOKEN:-nothing}"'
      ].join('\n');
      // Async: the fake server shares this process
      const { stdout } = await execAsync('zsh', ['-c', body], {
        env: {
          PATH: process.env['PATH'] ?? '',
          HOME: dir,
          AGENT_QUEUE_GITHUB_API: api
        }
      });
      return {
        stdout,
        notes: existsSync(notes) ? readFileSync(notes, 'utf8') : ''
      };
    };

    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), 'run-sh-app-'));
      key = join(dir, 'app.pem');
      spawnSync('openssl', [
        'genpkey',
        '-algorithm',
        'RSA',
        '-pkeyopt',
        'rsa_keygen_bits:2048',
        '-out',
        key
      ]);
      chmodSync(key, 0o600);
      server = createServer((req, res) => {
        const send = (status: number, json: unknown) => {
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(json));
        };
        req.resume();
        req.on('end', () => {
          if (req.method === 'POST') send(201, { token: TOKEN });
          else if (req.url === '/app') send(200, { slug: 'codeware-agent' });
          else send(200, { id: 7 });
        });
      });
      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
      );
      const address = server.address();
      if (address === null || typeof address === 'string') {
        throw new Error('no port');
      }
      api = `http://127.0.0.1:${address.port}`;
    });

    afterAll(async () => {
      // Unset when requireTools failed the suite first
      if (!server) return;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    });

    it('gives the reads the App token and keeps it from the rest of the run', async () => {
      const result = await exec(true);
      expect(result.stdout.trim().split('\n')).toEqual([
        `gh sees ${TOKEN}`,
        'outside sees nothing'
      ]);
      expect(result.notes).toBe('');
    });

    it('falls back to the signed-in user with a warning', async () => {
      const result = await exec(false);
      expect(result.stdout.trim().split('\n')).toEqual([
        'gh sees nothing',
        'outside sees nothing'
      ]);
      expect(result.notes).toContain(
        'warn: GitHub reads as the signed-in user: github app:'
      );
      expect(result.notes).toContain('not readable');
    });
  });
});

describe('run.sh to_main', () => {
  const fn = SCRIPT.match(/^to_main\(\) \{\n[\s\S]*?\n\}\n/m)?.[0] ?? '';
  requireTools('zsh');
  let root: string;

  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();

  // A checkout one commit behind origin/main; the new commit changes the lockfile or not
  const setup = (lockChanged: boolean) => {
    const origin = join(root, 'origin');
    mkdirSync(origin);
    git(origin, 'init', '-q', '-b', 'main');
    writeFileSync(join(origin, 'pnpm-lock.yaml'), 'a\n');
    git(origin, 'add', 'pnpm-lock.yaml');
    git(origin, 'commit', '-q', '-m', 'one');
    git(root, 'clone', '-q', origin, join(root, 'work'));
    if (lockChanged) writeFileSync(join(origin, 'pnpm-lock.yaml'), 'b\n');
    git(origin, 'commit', '-q', '--allow-empty', '-am', 'two');
    git(join(root, 'work'), 'fetch', '-q', 'origin');
  };

  // A stub pnpm that logs its arguments and exits with the given status
  const stub = (status: number) => {
    const bin = join(root, 'bin');
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'pnpm'),
      `#!/bin/sh\necho "$@" >> "${root}/pnpm.calls"\nexit ${status}\n`
    );
    chmodSync(join(bin, 'pnpm'), 0o755);
  };

  const run = (args = 'planning', cwd = `${root}/work`) => {
    const script = [
      'set -euo pipefail',
      `LOGS="${root}"; REPO="${root}/work"`,
      `note() { print -r -- "$*" >> "$LOGS/notes"; }`,
      `record() { print -r -- "$*" >> "$LOGS/records"; }`,
      fn,
      `cd "${cwd}"`,
      `to_main ${args}`,
      'print done >> "$LOGS/notes"'
    ].join('\n');
    return spawnSync('zsh', ['-c', script], {
      env: { ...process.env, PATH: `${root}/bin:${process.env['PATH']}` },
      encoding: 'utf8'
    });
  };
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'to-main-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('is found in run.sh', () => {
    expect(fn).toContain('to_main()');
  });

  // node_modules as installed from the lockfile with the given content
  const installedFrom = (content: string) => {
    const modules = join(root, 'work', 'node_modules');
    mkdirSync(modules, { recursive: true });
    const hash = execFileSync('git', ['hash-object', '--stdin'], {
      input: content,
      encoding: 'utf8'
    }).trim();
    writeFileSync(join(modules, '.cdwr-lockfile'), `${hash}\n`);
  };
  const marker = () => read('work/node_modules/.cdwr-lockfile').trim();
  const lockHash = () =>
    git(join(root, 'work'), 'hash-object', 'pnpm-lock.yaml');

  it('installs when the lockfile changed', () => {
    setup(true);
    installedFrom('a\n');
    stub(0);
    expect(run().status).toBe(0);
    expect(read('pnpm.calls')).toBe(
      `-C ${root}/work install --frozen-lockfile\n`
    );
    expect(read('records')).toBe('');
    expect(marker()).toBe(lockHash());
  });

  it('does not install when node_modules matches', () => {
    setup(false);
    installedFrom('a\n');
    stub(0);
    expect(run().status).toBe(0);
    expect(read('pnpm.calls')).toBe('');
  });

  it('installs when nothing says what node_modules has', () => {
    setup(false);
    stub(0);
    expect(run().status).toBe(0);
    expect(read('pnpm.calls')).toBe(
      `-C ${root}/work install --frozen-lockfile\n`
    );
  });

  it('warns, carries on, and retries on the next run', () => {
    setup(true);
    installedFrom('a\n');
    stub(1);
    expect(run().status).toBe(0);
    expect(read('records')).toContain('install failed after a lockfile change');
    expect(read('notes')).toContain('done');
    expect(run().status).toBe(0);
    const call = `-C ${root}/work install --frozen-lockfile\n`;
    expect(read('pnpm.calls')).toBe(call + call);
  });

  it('with quiet, a failed install is only noted', () => {
    setup(true);
    installedFrom('a\n');
    stub(1);
    expect(run('platform quiet').status).toBe(0);
    expect(read('notes')).toContain('install failed after a lockfile change');
    expect(read('records')).toBe('');
  });

  it('with quiet, a dirty worktree is only noted', () => {
    setup(true);
    stub(0);
    // origin/main changed the lockfile, so a local edit of it blocks the switch
    writeFileSync(join(root, 'work', 'pnpm-lock.yaml'), 'dirty\n');
    expect(run('platform quiet').status).toBe(0);
    expect(read('notes')).toContain('worktree not clean');
    expect(read('records')).toBe('');
    expect(read('pnpm.calls')).toBe('');
  });

  it('moves the checkout from another cwd', () => {
    setup(true);
    installedFrom('a\n');
    stub(0);
    expect(run('planning', '/').status).toBe(0);
    expect(git(join(root, 'work'), 'rev-parse', 'HEAD')).toBe(
      git(join(root, 'origin'), 'rev-parse', 'HEAD')
    );
    expect(read('pnpm.calls')).toBe(
      `-C ${root}/work install --frozen-lockfile\n`
    );
    expect(marker()).toBe(lockHash());
  });
});

describe('run.sh implement_live', () => {
  const fn = SCRIPT.match(/^implement_live\(\) \{\n[\s\S]*?\n\}\n/m)?.[0] ?? '';
  requireTools('zsh');
  let root: string;

  const live = () =>
    spawnSync('zsh', ['-c', `HOME_DIR="${root}"\n${fn}\nimplement_live`], {
      encoding: 'utf8'
    }).status === 0;
  const lock = (pid?: string) => {
    mkdirSync(join(root, 'implement.lock'));
    if (pid !== undefined)
      writeFileSync(join(root, 'implement.lock', 'pid'), `${pid}\n`);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'impl-live-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('is found in run.sh', () => {
    expect(fn).toContain('implement_live()');
  });

  it('is false without a lock', () => {
    expect(live()).toBe(false);
  });

  it('is true while the pid in the lock answers', () => {
    lock(String(process.pid));
    expect(live()).toBe(true);
  });

  it('is false when the pid in the lock is gone', () => {
    lock(String(spawnSync('true').pid));
    expect(live()).toBe(false);
  });

  it('is true for a fresh lock without a pid', () => {
    lock();
    expect(live()).toBe(true);
  });

  it('is false for a lock without a pid over a minute old', () => {
    lock();
    const old = new Date(Date.now() - 2 * 60 * 1000);
    utimesSync(join(root, 'implement.lock'), old, old);
    expect(live()).toBe(false);
  });
});

describe('run.sh queue lock', () => {
  const cut = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  const fns = ['run_lock_live', 'take_run_lock', 'drop_run_lock'].map(cut);
  requireTools('zsh');
  let root: string;

  const lockDir = () => join(root, 'lock');
  const lock = (pid?: string) => {
    mkdirSync(lockDir());
    if (pid !== undefined) writeFileSync(join(lockDir(), 'pid'), `${pid}\n`);
  };
  const age = () => {
    const old = new Date(Date.now() - 2 * 60 * 1000);
    utimesSync(lockDir(), old, old);
  };
  const dead = () => String(spawnSync('true').pid);
  // runs the helpers with note writing to $HOME_DIR/notes
  const sh = (call: string) =>
    spawnSync(
      'zsh',
      [
        '-c',
        [
          `HOME_DIR="${root}"`,
          'note() { print -r -- "$*" >> "$HOME_DIR/notes"; }',
          ...fns,
          call
        ].join('\n')
      ],
      { encoding: 'utf8' }
    ).status;
  const pidFile = () => readFileSync(join(lockDir(), 'pid'), 'utf8').trim();
  const notes = () =>
    existsSync(join(root, 'notes'))
      ? readFileSync(join(root, 'notes'), 'utf8')
      : '';

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'run-lock-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('is found in run.sh', () => {
    for (const f of fns) expect(f).not.toBe('');
  });

  it('takes a free lock and writes the owner pid', () => {
    expect(sh('take_run_lock 4242')).toBe(0);
    expect(pidFile()).toBe('4242');
    expect(notes()).toBe('');
  });

  it('clears a lock whose pid is gone and takes it', () => {
    const gone = dead();
    lock(gone);
    expect(sh('take_run_lock 4242')).toBe(0);
    expect(pidFile()).toBe('4242');
    expect(notes()).toContain(`warn: cleared lock; its run ${gone} is gone`);
  });

  it('leaves a stale lock alone while another run clears it', () => {
    lock(dead());
    mkdirSync(join(root, 'lock.takeover'));
    expect(sh('take_run_lock 4242')).not.toBe(0);
    expect(pidFile()).not.toBe('4242');
    expect(notes()).toBe('');
  });

  it('clears a takeover left by a killed run after a minute', () => {
    lock(dead());
    const takeover = join(root, 'lock.takeover');
    mkdirSync(takeover);
    const old = new Date(Date.now() - 2 * 60 * 1000);
    utimesSync(takeover, old, old);
    expect(sh('take_run_lock 4242')).toBe(0);
    expect(pidFile()).toBe('4242');
    expect(existsSync(takeover)).toBe(false);
  });

  it('keeps a lock whose pid answers', () => {
    lock(String(process.pid));
    expect(sh('take_run_lock 4242')).not.toBe(0);
    expect(pidFile()).toBe(String(process.pid));
    expect(notes()).toBe('');
    expect(sh('run_lock_live')).toBe(0);
  });

  it('keeps a fresh lock without a pid', () => {
    lock();
    expect(sh('take_run_lock 4242')).not.toBe(0);
    expect(existsSync(join(lockDir(), 'pid'))).toBe(false);
  });

  it('clears a lock without a pid over a minute old', () => {
    lock();
    age();
    expect(sh('take_run_lock 4242')).toBe(0);
    expect(pidFile()).toBe('4242');
    expect(notes()).toContain('warn: cleared lock; its run ? is gone');
  });

  it('is not live without a lock', () => {
    expect(sh('run_lock_live')).not.toBe(0);
  });

  it('drops only its own lock', () => {
    lock('4242');
    expect(sh('drop_run_lock 1111')).toBe(0);
    expect(existsSync(lockDir())).toBe(true);
    expect(sh('drop_run_lock 4242')).toBe(0);
    expect(existsSync(lockDir())).toBe(false);
  });

  it('leaves a lock without a pid when dropping', () => {
    lock();
    expect(sh('drop_run_lock 4242')).toBe(0);
    expect(existsSync(lockDir())).toBe(true);
  });

  it('platform_move writes its own pid, not the parent', () => {
    const move = cut('platform_move');
    const r = spawnSync(
      'zsh',
      [
        '-c',
        [
          `HOME_DIR="${root}"`,
          'exec >/dev/null 2>&1',
          'zmodload zsh/system',
          'note() { :; }',
          'implement_near() {',
          '  cat "$HOME_DIR/lock/pid" > "$HOME_DIR/seen"',
          '  print -r -- "$sysparams[pid]" > "$HOME_DIR/own"',
          '  return 0',
          '}',
          ...fns,
          move,
          '( platform_move )',
          'print -r -- "$$" > "$HOME_DIR/parent"'
        ].join('\n')
      ],
      { encoding: 'utf8' }
    );
    expect(r.status).toBe(0);
    const seen = readFileSync(join(root, 'seen'), 'utf8').trim();
    expect(seen).toBe(readFileSync(join(root, 'own'), 'utf8').trim());
    expect(seen).not.toBe(readFileSync(join(root, 'parent'), 'utf8').trim());
    expect(existsSync(lockDir())).toBe(false);
  });
});

describe('run.sh page_check', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  const LIB = readFileSync(
    fileURLToPath(new URL('../../../agent-queue/lib.sh', import.meta.url)),
    'utf8'
  );
  requireTools('zsh', 'jq');
  let root: string;

  const answer = (full: Record<string, boolean>) => ({
    data: Object.fromEntries(
      Object.entries(full).map(([alias, hasNextPage]) => [
        alias,
        { pageInfo: { hasNextPage }, nodes: [] }
      ])
    )
  });

  // Runs page_check on `input` as the step `step`; `check` runs it as --check does
  const run = (input: unknown, step = 'plan', check = false) => {
    writeFileSync(join(root, 'answer.json'), JSON.stringify(input));
    const script = [
      `ROOT="${root}"; HOME_DIR="${root}"; check=${check}`,
      `note() { print -r -- "$*" >> "$ROOT/notes"; }`,
      `record() { print -r -- "$*" >> "$ROOT/records"; }`,
      `watch() { jq -L "${DIR}" "$@"; }`,
      PAGE_CHECK,
      `page_check ${step} "the tickets" < "$ROOT/answer.json"; print -r -- "rc=$?"`
    ].join('\n');
    return spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
  };
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'page-check-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('is found in run.sh', () => {
    expect(PAGE_CHECK).toContain('page_warn() {');
    expect(PAGE_CHECK).toContain('page_check() {');
  });

  it('notes and records a full page', () => {
    const result = run(answer({ issues: true }));
    expect(result.stdout).toContain('rc=0');
    expect(read('notes')).toBe(
      'warn: plan: the tickets filled a page, the rest not read\n'
    );
    expect(read('records')).toBe('warn  plan: page limit reached\n');
    expect(read('page-warned-plan')).toMatch(/^\d+\n$/);
  });

  it('names an alias other than issues', () => {
    run(answer({ issues: false, merged: true }), 'attended');
    expect(read('notes')).toBe(
      'warn: attended: the tickets (merged) filled a page, the rest not read\n'
    );
    expect(read('records')).toBe(
      'warn  attended: page limit reached (merged)\n'
    );
  });

  it('keeps a stamp per alias, so one full alias does not hide another', () => {
    run(answer({ issues: true, merged: true }), 'attended');
    expect(read('records')).toBe(
      'warn  attended: page limit reached\nwarn  attended: page limit reached (merged)\n'
    );
    expect(read('page-warned-attended')).toMatch(/^\d+\n$/);
    expect(read('page-warned-attended-merged')).toMatch(/^\d+\n$/);
  });

  it('records a step at most once an hour, and notes it every time', () => {
    run(answer({ issues: true }));
    run(answer({ issues: true }));
    expect(read('notes').trim().split('\n')).toHaveLength(2);
    expect(read('records')).toBe('warn  plan: page limit reached\n');
  });

  it('records again after an hour', () => {
    writeFileSync(
      join(root, 'page-warned-plan'),
      `${Math.floor(Date.now() / 1000) - 3601}\n`
    );
    run(answer({ issues: true }));
    expect(read('records')).toBe('warn  plan: page limit reached\n');
  });

  it('keeps each step to its own hour', () => {
    run(answer({ issues: true }), 'plan');
    run(answer({ issues: true }), 'suggest');
    expect(read('records')).toBe(
      'warn  plan: page limit reached\nwarn  suggest: page limit reached\n'
    );
  });

  it.each([
    ['below the cap', answer({ issues: false, merged: false })],
    ['without pageInfo', { data: { issues: { nodes: [] } } }],
    ['an error answer', { errors: [{ message: 'nope' }] }]
  ])('is quiet %s', (_, input) => {
    const result = run(input);
    expect(result.stdout).toContain('rc=0');
    expect(read('notes')).toBe('');
    expect(read('records')).toBe('');
  });

  it('only notes on --check, with no stamp', () => {
    run(answer({ issues: true }), 'plan', true);
    expect(read('notes')).toContain('warn: plan:');
    expect(existsSync(join(root, 'page-warned-plan'))).toBe(false);
  });

  it('asks every alias of the attended query for its page', () => {
    const query = LIB.slice(
      LIB.indexOf("read -r -d '' ATTENDED_QUERY"),
      LIB.indexOf('\nGQL\n', LIB.indexOf("read -r -d '' ATTENDED_QUERY"))
    );
    // issues, merged and canceled through the fragment, subissues on its own
    expect(query).toMatch(
      /fragment queued on IssueConnection \{\n(\s*#.*\n)?\s*pageInfo \{ hasNextPage( endCursor)? \}/
    );
    expect(query).toMatch(
      /subissues: issues\([\s\S]*?\}\) \{\n\s*pageInfo \{ hasNextPage \}/
    );
  });

  it('gives each part and the subissues alias the parent data the plan check reads', () => {
    const start = SCRIPT.indexOf("read -r -d '' PARTS");
    const parts = SCRIPT.slice(start, SCRIPT.indexOf('\nGQL\n', start));
    const attended = LIB.slice(
      LIB.indexOf('subissues: issues('),
      LIB.indexOf('\n}\nfragment queued')
    );
    for (const query of [parts, attended]) {
      expect(query).toContain('creator { id }');
      expect(query).toContain('labels { nodes { name } }');
      expect(query).toContain(
        'comments(first: 50, orderBy: createdAt) { pageInfo { hasNextPage } nodes { body createdAt user { id app } } }'
      );
      expect(query).toContain(
        'history(first: 50) { pageInfo { hasNextPage } nodes { createdAt actor { id app } addedLabels { name } } }'
      );
    }
  });

  it('gives each blocker of a part the fields agent_work reads', () => {
    const heredoc = (source: string, name: string) => {
      const start = source.indexOf(`read -r -d '' ${name}`);
      return source.slice(start, source.indexOf('\nGQL\n', start));
    };
    const blocker = (query: string) =>
      query.slice(query.indexOf('inverseRelations(first: 20)'));
    const subissues = LIB.slice(
      LIB.indexOf('subissues: issues('),
      LIB.indexOf('\n}\nfragment queued')
    );
    for (const query of [
      heredoc(SCRIPT, 'PARTS'),
      subissues,
      heredoc(LIB, 'TREE_QUERY')
    ]) {
      expect(blocker(query)).toContain('children(first: 1) { nodes { id } }');
      expect(blocker(query)).toContain(
        'agentComments: comments(first: 1, filter: { body: { startsWith: "**Agent" } }) { nodes { body } }'
      );
    }
  });

  it('keeps MERGED_QUERY the merged alias of the attended query', () => {
    const heredoc = (name: string) => {
      const start = LIB.indexOf(`read -r -d '' ${name}`);
      return LIB.slice(start, LIB.indexOf('\nGQL\n', start));
    };
    const attended = heredoc('ATTENDED_QUERY');
    const merged = heredoc('MERGED_QUERY');
    const filter = merged.slice(
      merged.indexOf('filter: {\n') + 'filter: {\n'.length,
      merged.indexOf('  }) { ...queued }')
    );
    expect(filter).toContain('notStartsWith: "agent:"');
    expect(attended).toContain(filter);
    const fragment = merged.slice(merged.indexOf('fragment queued'));
    expect(attended).toContain(fragment);
  });

  it.each([
    ['QUERY', 'page_check plan '],
    ['IDEAS', 'page_check suggest '],
    ['PLANNED', 'page_check planned '],
    ['PARENTS', 'page_check close '],
    ['PARTS', 'page_check label ']
  ])('%s asks for its page and its answer is checked', (name, call) => {
    const start = SCRIPT.indexOf(`read -r -d '' ${name} <<'GQL'`);
    const query = SCRIPT.slice(start, SCRIPT.indexOf('\nGQL\n', start));
    expect(query).toContain('pageInfo { hasNextPage }');
    // The variable the answer is read into, then the check of that variable after the read
    const read = SCRIPT.match(new RegExp(`(\\w+)="\\$\\(linear "\\$${name}"`));
    expect(read).not.toBeNull();
    const at = SCRIPT.indexOf(read?.[0] ?? '');
    const line = SCRIPT.slice(SCRIPT.indexOf(call, at)).split('\n')[0];
    expect(SCRIPT.indexOf(call, at)).toBeGreaterThan(at);
    expect(line).toContain(`<<<"$${read?.[1]}"`);
  });

  it('checks the attended answer before its aliases merge', () => {
    const body = SCRIPT.slice(SCRIPT.indexOf('\nattended() {'));
    const check = body.indexOf('page_check attended ');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(body.indexOf('attended_nodes <<<'));
  });
});

describe('run.sh close_parents', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  // The queries and the function as written in run.sh
  const source = SCRIPT.slice(
    SCRIPT.indexOf("read -r -d '' PARENTS"),
    SCRIPT.indexOf('\n}\n', SCRIPT.indexOf('close_parents() {')) + 3
  );
  requireTools('zsh', 'jq');
  let root: string;

  const PARENTS = {
    data: {
      issues: {
        nodes: [
          {
            parent: {
              id: 'uuid-100',
              identifier: 'COD-100',
              state: { type: 'started' },
              team: { key: 'COD' },
              labels: { nodes: [] },
              children: {
                nodes: [
                  {
                    identifier: 'COD-101',
                    state: { type: 'completed' },
                    labels: { nodes: [{ name: 'agent:review' }] }
                  }
                ],
                pageInfo: { hasNextPage: false }
              }
            }
          }
        ]
      },
      teams: {
        nodes: [
          {
            states: {
              nodes: [
                { id: 'st-done', name: 'Done', type: 'completed', position: 1 }
              ]
            }
          }
        ]
      }
    }
  };

  // Runs close_parents with a fake Linear; `update` is what the close answers
  const run = (update: unknown, parents: unknown = PARENTS) => {
    writeFileSync(join(root, 'parents.json'), JSON.stringify(parents));
    writeFileSync(join(root, 'update.json'), JSON.stringify(update));
    const script = [
      `ROOT="${root}"; HOME_DIR="${root}"; check=false`,
      `note() { print -r -- "$*" >> "$ROOT/notes"; }`,
      `record() { print -r -- "$*" >> "$ROOT/records"; }`,
      `notice() { print -r -- "$*" >> "$ROOT/notices"; }`,
      `watch() { jq -L "${DIR}" "$@"; }`,
      'watch_err() { :; }',
      PAGE_CHECK,
      'linear() {',
      '  case "$1" in',
      '    *issueUpdate*) print -r -- "close $2" >> "$ROOT/calls"; cat "$ROOT/update.json" ;;',
      '    *commentCreate*) print -r -- "comment $2" >> "$ROOT/calls"; print -r -- \'{"data":{"commentCreate":{"success":true}}}\' ;;',
      '    *) cat "$ROOT/parents.json" ;;',
      '  esac',
      '}',
      source,
      'close_parents; print -r -- "rc=$?"'
    ].join('\n');
    return spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
  };
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'close-parents-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('is found in run.sh', () => {
    expect(source).toContain('close_parents() {');
    expect(source).toContain("read -r -d '' CLOSE_COMMENT");
  });

  it('reads only sub-issues whose parent is still open', () => {
    expect(source).toContain(
      'parent: { null: false, state: { type: { nin: ["completed", "canceled", "duplicate"] } } }'
    );
  });

  it('closes a ready parent once, then comments', () => {
    const result = run({ data: { issueUpdate: { success: true } } });
    expect(result.stdout).toContain('rc=0');
    expect(read('calls').trim().split('\n')).toEqual([
      'close {"id":"uuid-100","state":"st-done"}',
      `comment ${JSON.stringify({ id: 'uuid-100', body: '**Agent: closed** all sub-issues are closed: COD-101 (Done).' })}`
    ]);
    expect(read('records')).toBe('closed COD-100 all sub-issues are closed\n');
    expect(read('notices')).toBe(
      'info scheduler COD-100: closed, all sub-issues are closed\n'
    );
    expect(read('closed-parents')).toBe('COD-100\n');
  });

  it('leaves a parent it closed before alone', () => {
    writeFileSync(join(root, 'closed-parents'), 'COD-100\n');
    const result = run({ data: { issueUpdate: { success: true } } });
    expect(result.stdout).toContain('rc=0');
    expect(read('calls')).toBe('');
    expect(read('records')).toBe('');
  });

  it('only warns when the close fails, and posts no comment', () => {
    const result = run({ errors: [{ message: 'nope' }] });
    expect(result.stdout).toContain('rc=0');
    expect(read('calls')).not.toContain('comment');
    expect(read('records')).toBe('warn COD-100 close: parent close failed\n');
    expect(read('notes')).toContain('warn: close: COD-100 failed ("nope")');
    expect(read('notices')).toBe('');
    expect(read('closed-parents')).toBe('');
  });

  it('warns on a full page and still closes what it read', () => {
    const full = {
      data: {
        ...PARENTS.data,
        issues: { ...PARENTS.data.issues, pageInfo: { hasNextPage: true } }
      }
    };
    const result = run({ data: { issueUpdate: { success: true } } }, full);
    expect(result.stdout).toContain('rc=0');
    expect(read('notes')).toContain(
      'warn: close: the closed sub-issues of open parents filled a page, the rest not read'
    );
    expect(read('records')).toBe(
      'warn  close: page limit reached\nclosed COD-100 all sub-issues are closed\n'
    );
  });

  it('asks Linear whether the page is full', () => {
    expect(source).toContain('pageInfo { hasNextPage }\n    nodes {');
    expect(source).toContain('page_check close ');
  });
});

describe('run.sh clear_labels', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  // The query, the pending file and the function as written in run.sh
  const source = SCRIPT.slice(
    SCRIPT.indexOf("read -r -d '' CLOSED_LABELLED"),
    SCRIPT.indexOf('\n}\n', SCRIPT.indexOf('clear_labels() {')) + 3
  );
  requireTools('zsh', 'jq');
  let root: string;

  const APP = 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841';
  const ticket = (
    n: number,
    label: string,
    over: Record<string, unknown> = {}
  ) => ({
    id: `uuid-${n}`,
    identifier: `COD-${n}`,
    completedAt: '2026-10-01T00:00:00Z',
    state: { type: 'completed' },
    team: { key: 'COD' },
    labels: {
      nodes: [
        { id: `id-${label}`, name: label },
        { id: 'id-bug', name: 'bug' }
      ]
    },
    comments: { nodes: [], pageInfo: { hasNextPage: false } },
    ...over
  });
  const page = (nodes: unknown[], next: string | null = null) => ({
    data: {
      issues: {
        pageInfo: { hasNextPage: next !== null, endCursor: next },
        nodes
      }
    }
  });
  const OK = { data: { issueUpdate: { success: true } } };
  const POSTED = { data: { commentCreate: { success: true } } };

  // Runs clear_labels with a fake Linear: the query answers pages[after], keyed by cursor (null
  // for the first); `update` and `comment` are what the unlabel and the comment answer
  const run = (
    pages: Record<string, unknown>,
    update: unknown = OK,
    comment: unknown = POSTED,
    fresh = ''
  ) => {
    writeFileSync(join(root, 'pages.json'), JSON.stringify(pages));
    writeFileSync(join(root, 'update.json'), JSON.stringify(update));
    writeFileSync(join(root, 'comment.json'), JSON.stringify(comment));
    const script = [
      `ROOT="${root}"; HOME_DIR="${root}"; check=false`,
      `UNLABEL='mutation issueUpdate'; CLOSE_COMMENT='mutation commentCreate'`,
      `note() { print -r -- "$*" >> "$ROOT/notes"; }`,
      `record() { print -r -- "$*" >> "$ROOT/records"; }`,
      `notice() { print -r -- "$*" >> "$ROOT/notices"; }`,
      `watch() { jq -L "${DIR}" "$@"; }`,
      'watch_err() { :; }',
      PAGE_CHECK,
      'linear() {',
      '  case "$1" in',
      '    *issueUpdate*) print -r -- "unlabel $2" >> "$ROOT/calls"; cat "$ROOT/update.json" ;;',
      '    *commentCreate*) print -r -- "comment $2" >> "$ROOT/calls"; cat "$ROOT/comment.json" ;;',
      '    *) jq -c --argjson v "$2" \'.[$v.after | tostring]\' "$ROOT/pages.json" ;;',
      '  esac',
      '}',
      source,
      `clear_labels ${fresh}; print -r -- "rc=$?"`
    ].join('\n');
    return spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
  };
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  const calls = () => read('calls').trim().split('\n').filter(Boolean);

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'clear-labels-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('is found in run.sh', () => {
    expect(source).toContain('clear_labels() {');
    expect(source).toContain(
      'labels: { some: { name: { startsWith: "agent:" } } }'
    );
    expect(source).toContain(
      'state: { type: { in: ["completed", "canceled", "duplicate"] } }'
    );
  });

  it('removes only the agent label, then comments', () => {
    const result = run({ null: page([ticket(1, 'agent:ready')]) });
    expect(result.stdout).toContain('rc=0');
    expect(calls()).toEqual([
      'unlabel {"id":"uuid-1","remove":["id-agent:ready"]}',
      `comment ${JSON.stringify({ id: 'uuid-1', body: '**Agent: label cleared** agent:ready (the ticket is Done).' })}`
    ]);
    expect(read('records')).toBe('cleared  labels cleared from COD-1\n');
    expect(read('notices')).toBe('');
  });

  it('reads every page up to 4 and warns when a fifth is left', () => {
    const result = run({
      null: page([ticket(1, 'agent:ready')], 'c1'),
      c1: page([ticket(2, 'agent:planned')], 'c2'),
      c2: page([ticket(3, 'agent:working')], 'c3'),
      c3: page([ticket(4, 'agent:needs-input')], 'c4'),
      c4: page([ticket(5, 'agent:ready')])
    });
    expect(result.stdout).toContain('rc=0');
    expect(calls().filter((c) => c.startsWith('unlabel'))).toHaveLength(4);
    expect(read('calls')).not.toContain('uuid-5');
    expect(read('notes')).toContain(
      'warn: clear: the closed tickets with an agent label filled a page'
    );
  });

  it('leaves a ticket the clear keeps alone', () => {
    const open = ticket(1, 'agent:review', {
      comments: {
        nodes: [
          {
            body: '**Agent: PR ready** x\n\nHand-off checklist:\n- [ ] check',
            createdAt: '2026-10-01T00:00:00Z',
            user: { id: APP, app: true }
          }
        ],
        pageInfo: { hasNextPage: false }
      }
    });
    const result = run({ null: page([open]) });
    expect(result.stdout).toContain('rc=0');
    expect(read('calls')).toBe('');
    expect(read('records')).toBe('');
  });

  it('keeps agent:review after a failed watch, which may have left watch.json stale', () => {
    const merged = ticket(1, 'agent:review', {
      comments: {
        nodes: [
          {
            body: '**Agent: PR ready** x\n\nHand-off checklist:\n- [x] check',
            createdAt: '2026-10-01T00:00:00Z',
            user: { id: APP, app: true }
          }
        ],
        pageInfo: { hasNextPage: false }
      }
    });
    const stale = run({ null: page([merged]) }, OK, POSTED, 'false');
    expect(stale.stdout).toContain('rc=0');
    expect(read('calls')).toBe('');
    const fresh = run({ null: page([merged]) }, OK, POSTED, 'true');
    expect(fresh.stdout).toContain('rc=0');
    expect(calls()[0]).toBe(
      'unlabel {"id":"uuid-1","remove":["id-agent:review"]}'
    );
  });

  it('only warns when the unlabel fails, and posts no comment', () => {
    const result = run(
      { null: page([ticket(1, 'agent:ready')]) },
      { errors: [{ message: 'nope' }] }
    );
    expect(result.stdout).toContain('rc=0');
    expect(read('calls')).not.toContain('comment');
    expect(read('records')).toBe('warn COD-1 clear: label not cleared\n');
    expect(read('notes')).toContain('warn: clear: COD-1 failed ("nope")');
    expect(read('label-cleared-comments')).toBe('');
  });

  it('keeps a refused comment and posts it on the next run', () => {
    const pages = { null: page([ticket(1, 'agent:ready')]) };
    run(pages, OK, { errors: [{ message: 'nope' }] });
    expect(read('records')).toContain(
      'warn COD-1 clear: cleared without its comment'
    );
    const vars = {
      id: 'uuid-1',
      body: '**Agent: label cleared** agent:ready (the ticket is Done).'
    };
    expect(read('label-cleared-comments')).toBe(`${JSON.stringify(vars)}\n`);

    // The label is gone now, so the next read has nothing to clear
    rmSync(join(root, 'calls'));
    const result = run({ null: page([]) });
    expect(result.stdout).toContain('rc=0');
    expect(calls()).toEqual([`comment ${JSON.stringify(vars)}`]);
    expect(existsSync(join(root, 'label-cleared-comments'))).toBe(false);
  });

  it('fails with Linear’s error when the read fails', () => {
    const result = run({ null: { errors: [{ message: 'down' }] } });
    expect(result.stdout).toContain('Linear error "down"');
    expect(result.stdout).toContain('rc=1');
    expect(existsSync(join(root, 'closed-labelled-pages.jsonl'))).toBe(false);
  });
});

describe('run.sh label_parts', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  // The queries and the function as written in run.sh
  const source = SCRIPT.slice(
    SCRIPT.indexOf("read -r -d '' PARTS"),
    SCRIPT.indexOf('\n}\n', SCRIPT.indexOf('label_parts() {')) + 3
  );
  requireTools('zsh', 'jq');
  let root: string;

  const part = (
    description: string,
    comments: unknown[] = [],
    labels: Array<{ name: string }> = [],
    over: Record<string, unknown> = {}
  ) => ({
    data: {
      issues: {
        nodes: [
          {
            id: 'uuid-102',
            identifier: 'COD-102',
            description,
            comments: { nodes: comments },
            team: { key: 'COD' },
            parent: { identifier: 'COD-100', state: { type: 'started' } },
            state: { type: 'backlog' },
            labels: { nodes: labels },
            inverseRelations: {
              nodes: [
                {
                  type: 'blocks',
                  issue: {
                    identifier: 'COD-101',
                    completedAt: '2026-11-01T00:00:00Z',
                    state: { type: 'completed' },
                    labels: { nodes: [{ name: 'agent:review' }] }
                  }
                }
              ],
              pageInfo: { hasNextPage: false }
            },
            ...over
          }
        ]
      },
      issueLabels: { nodes: [{ id: 'lbl-ready', team: { key: 'COD' } }] }
    }
  });

  // Runs label_parts with a fake Linear; `update` is what the label update answers
  const run = (
    update: unknown,
    description = '## Report\n\nDone.',
    comments: unknown[] = [],
    labels: Array<{ name: string }> = [],
    over: Record<string, unknown> = {}
  ) => {
    writeFileSync(
      join(root, 'parts.json'),
      JSON.stringify(part(description, comments, labels, over))
    );
    writeFileSync(join(root, 'update.json'), JSON.stringify(update));
    const script = [
      `ROOT="${root}"; HOME_DIR="${root}"; check=false`,
      `note() { print -r -- "$*" >> "$ROOT/notes"; }`,
      `record() { print -r -- "$*" >> "$ROOT/records"; }`,
      `notice() { print -r -- "$*" >> "$ROOT/notices"; }`,
      `watch() { jq -L "${DIR}" "$@"; }`,
      'watch_err() { :; }',
      PAGE_CHECK,
      'linear() {',
      '  case "$1" in',
      '    *issueUpdate*) print -r -- "label $2" >> "$ROOT/calls"; cat "$ROOT/update.json" ;;',
      '    *commentCreate*) print -r -- "comment $2" >> "$ROOT/calls"; print -r -- \'{"data":{"commentCreate":{"success":true}}}\' ;;',
      '    *) cat "$ROOT/parts.json" ;;',
      '  esac',
      '}',
      // The comment mutation is shared with close_parents
      SCRIPT.slice(
        SCRIPT.indexOf("read -r -d '' CLOSE_COMMENT"),
        SCRIPT.indexOf(
          'GQL\n',
          SCRIPT.indexOf("read -r -d '' CLOSE_COMMENT") + 40
        ) + 4
      ),
      source,
      'label_parts; print -r -- "rc=$?"'
    ].join('\n');
    return spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
  };
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'label-parts-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('is found in run.sh', () => {
    expect(source).toContain('label_parts() {');
    expect(source).toContain("read -r -d '' LABEL_PART");
    expect(source).toContain(
      'comments(first: 50, orderBy: createdAt) { nodes { body createdAt user { id app } } }'
    );
  });

  it('labels a ready part once, then comments', () => {
    const result = run({ data: { issueUpdate: { success: true } } });
    expect(result.stdout).toContain('rc=0');
    expect(read('calls').trim().split('\n')).toEqual([
      'label {"id":"uuid-102","label":"lbl-ready"}',
      `comment ${JSON.stringify({ id: 'uuid-102', body: '**Agent: labelled ready** every blocker is closed: COD-101 (Done).' })}`
    ]);
    expect(read('records')).toBe('labelled COD-102 every blocker is closed\n');
    expect(read('notices')).toBe(
      'info scheduler COD-102 labelled agent:ready: every blocker is closed\n'
    );
    expect(read('labelled-parts')).toBe('COD-102\n');
  });

  it('labels a part with no blockers, naming the approved split', () => {
    const agent = 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841';
    const result = run(
      { data: { issueUpdate: { success: true } } },
      undefined,
      [],
      [],
      {
        creator: { id: agent },
        createdAt: '2026-11-01T00:10:00Z',
        inverseRelations: { nodes: [], pageInfo: { hasNextPage: false } },
        parent: {
          identifier: 'COD-100',
          state: { type: 'started' },
          comments: {
            nodes: [
              {
                body: '**Agent: plan approved** ok',
                createdAt: '2026-11-01T00:00:00Z',
                user: { id: agent, app: true }
              }
            ]
          }
        }
      }
    );
    expect(result.stdout).toContain('rc=0');
    expect(read('calls').trim().split('\n')[1]).toBe(
      `comment ${JSON.stringify({ id: 'uuid-102', body: "**Agent: labelled ready** COD-100's split is approved and nothing blocks this part." })}`
    );
    expect(read('records')).toBe(
      "labelled COD-102 COD-100's split is approved\n"
    );
    expect(read('notices')).toBe(
      "info scheduler COD-102 labelled agent:ready: COD-100's split is approved\n"
    );
  });

  // A closed blocker with no agent label; `over` adds what makes it agent work
  const unlabelledBlocker = (over: Record<string, unknown>) => ({
    inverseRelations: {
      nodes: [
        {
          type: 'blocks',
          issue: {
            identifier: 'COD-101',
            completedAt: '2026-11-01T00:00:00Z',
            state: { type: 'completed' },
            labels: { nodes: [] },
            children: { nodes: [] },
            agentComments: { nodes: [] },
            ...over
          }
        }
      ],
      pageInfo: { hasNextPage: false }
    }
  });

  it('labels a part whose closed blocker was split', () => {
    const result = run(
      { data: { issueUpdate: { success: true } } },
      undefined,
      [],
      [],
      unlabelledBlocker({ children: { nodes: [{ id: 'uuid-103' }] } })
    );
    expect(result.stdout).toContain('rc=0');
    expect(read('labelled-parts')).toBe('COD-102\n');
  });

  it('labels a part whose closed blocker had its label cleared', () => {
    const result = run(
      { data: { issueUpdate: { success: true } } },
      undefined,
      [],
      [],
      unlabelledBlocker({
        agentComments: {
          nodes: [{ body: '**Agent: label cleared** agent:review' }]
        }
      })
    );
    expect(result.stdout).toContain('rc=0');
    expect(read('labelled-parts')).toBe('COD-102\n');
  });

  it('leaves a part whose closed blocker was never agent work', () => {
    const result = run(
      { data: { issueUpdate: { success: true } } },
      undefined,
      [],
      [],
      unlabelledBlocker({})
    );
    expect(result.stdout).toContain('rc=0');
    expect(read('calls')).toBe('');
    expect(read('labelled-parts')).toBe('');
  });

  it('leaves a part it labelled before alone', () => {
    writeFileSync(join(root, 'labelled-parts'), 'COD-102\n');
    const result = run({ data: { issueUpdate: { success: true } } });
    expect(result.stdout).toContain('rc=0');
    expect(read('calls')).toBe('');
    expect(read('records')).toBe('');
  });

  it('leaves a part the queue labelled on another host', () => {
    const result = run(
      { data: { issueUpdate: { success: true } } },
      undefined,
      [
        {
          body: '**Agent: labelled ready** every blocker is closed: COD-101 (Done).',
          createdAt: '2026-11-02T00:00:00Z',
          user: { id: 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841', app: true }
        }
      ]
    );
    expect(result.stdout).toContain('rc=0');
    expect(read('calls')).toBe('');
    expect(read('records')).toBe('');
  });

  it('leaves a part whose report asks Håkan first', () => {
    const result = run(
      { data: { issueUpdate: { success: true } } },
      '## Report\n\n**Ask me before implementing**\n'
    );
    expect(result.stdout).toContain('rc=0');
    expect(read('calls')).toBe('');
    expect(read('records')).toBe('');
    expect(read('labelled-parts')).toBe('');
  });

  it('only warns when the label fails, and posts no comment', () => {
    const result = run({ errors: [{ message: 'nope' }] });
    expect(result.stdout).toContain('rc=0');
    expect(read('calls')).not.toContain('comment');
    expect(read('records')).toBe('warn COD-102 label: part label failed\n');
    expect(read('notes')).toContain('warn: label: COD-102 failed ("nope")');
    expect(read('notices')).toBe('');
    expect(read('labelled-parts')).toBe('');
  });

  it('posts the comment again for a part it labelled whose comment failed', () => {
    writeFileSync(join(root, 'labelled-parts'), 'COD-102\n');
    const result = run({}, undefined, [], [{ name: 'agent:ready' }]);
    expect(result.stdout).toContain('rc=0');
    expect(read('calls').trim().split('\n')).toEqual([
      `comment ${JSON.stringify({ id: 'uuid-102', body: '**Agent: labelled ready** every blocker is closed: COD-101 (Done).' })}`
    ]);
    expect(read('notes')).toContain('label: COD-102 comment posted on retry');
    expect(read('records')).toBe('');
  });

  it('posts nothing more once the comment is there', () => {
    writeFileSync(join(root, 'labelled-parts'), 'COD-102\n');
    const result = run(
      {},
      undefined,
      [
        {
          body: '**Agent: labelled ready** every blocker is closed: COD-101 (Done).',
          createdAt: '2026-11-02T00:00:00Z',
          user: { id: 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841', app: true }
        }
      ],
      [{ name: 'agent:ready' }]
    );
    expect(result.stdout).toContain('rc=0');
    expect(read('calls')).toBe('');
  });
});

describe('run.sh promote_plans', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  const source = SCRIPT.slice(
    SCRIPT.indexOf("read -r -d '' PROMOTE <<"),
    SCRIPT.indexOf('\n}\n', SCRIPT.indexOf('promote_plans() {')) + 3
  );
  requireTools('zsh', 'jq');
  let root: string;

  const HAKAN = { id: 'hakan-id', app: false };
  const ticket = (comments: unknown[] = []) => ({
    data: {
      issues: {
        nodes: [
          {
            id: 'uuid-7',
            identifier: 'COD-7',
            description:
              '## Status\n\n| Step | What | Status |\n| --- | --- | --- |\n| 1 | Do it | Planned |\n',
            team: { key: 'COD' },
            state: { type: 'backlog' },
            labels: { nodes: [{ name: 'agent:ready' }] },
            comments: { nodes: comments },
            history: {
              nodes: [
                {
                  createdAt: '2026-11-29T10:00:00Z',
                  actor: HAKAN,
                  addedLabels: [{ name: 'agent:ready' }]
                }
              ]
            }
          }
        ]
      },
      ready: { nodes: [{ id: 'lbl-ready', team: { key: 'COD' } }] },
      planned: { nodes: [{ id: 'lbl-planned', team: { key: 'COD' } }] }
    }
  });
  const approval = {
    body: '**Agent: plan approved** agent:ready on a written plan counts as approval. An implementing run takes it next.',
    createdAt: '2026-11-29T10:00:30Z',
    user: { id: 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841', app: true }
  };

  // Runs promote_plans with a fake Linear; `comment` and `update` are what those mutations answer
  const run = (
    comments: unknown[],
    update: unknown = { data: { issueUpdate: { success: true } } },
    comment: unknown = { data: { commentCreate: { success: true } } },
    recheck: unknown = {
      data: { issue: { labels: { nodes: [{ name: 'agent:ready' }] } } }
    }
  ) => {
    writeFileSync(join(root, 'issues.json'), JSON.stringify(ticket(comments)));
    writeFileSync(join(root, 'update.json'), JSON.stringify(update));
    writeFileSync(join(root, 'comment.json'), JSON.stringify(comment));
    writeFileSync(join(root, 'recheck.json'), JSON.stringify(recheck));
    const script = [
      `ROOT="${root}"; HOME_DIR="${root}"; check=false`,
      `note() { print -r -- "$*" >> "$ROOT/notes"; }`,
      `record() { print -r -- "$*" >> "$ROOT/records"; }`,
      `notice() { print -r -- "$*" >> "$ROOT/notices"; }`,
      `watch() { jq -L "${DIR}" "$@"; }`,
      'watch_err() { :; }',
      PAGE_CHECK,
      'linear() {',
      '  case "$1" in',
      '    *issueUpdate*) print -r -- "swap $2" >> "$ROOT/calls"; cat "$ROOT/update.json" ;;',
      '    *commentCreate*) print -r -- "comment $2" >> "$ROOT/calls"; cat "$ROOT/comment.json" ;;',
      '    *issue\\(id*) cat "$ROOT/recheck.json" ;;',
      '    *) cat "$ROOT/issues.json" ;;',
      '  esac',
      '}',
      SCRIPT.slice(
        SCRIPT.indexOf("read -r -d '' CLOSE_COMMENT"),
        SCRIPT.indexOf(
          'GQL\n',
          SCRIPT.indexOf("read -r -d '' CLOSE_COMMENT") + 40
        ) + 4
      ),
      source,
      'promote_plans; print -r -- "rc=$?"'
    ].join('\n');
    return spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
  };
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  const SWAP = `swap ${JSON.stringify({ id: 'uuid-7', ready: 'lbl-ready', planned: 'lbl-planned' })}`;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'promote-plans-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('is found in run.sh', () => {
    expect(source).toContain('promote_plans() {');
    expect(source).toContain(
      'removedLabelIds: [$ready], addedLabelIds: [$planned]'
    );
  });

  it('posts the approval comment, then swaps the labels', () => {
    const result = run([]);
    expect(result.stdout).toContain('rc=0');
    const calls = read('calls').trim().split('\n');
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatch(
      /^comment \{"id":"uuid-7","body":"\*\*Agent: plan approved\*\*/
    );
    expect(calls[1]).toBe(SWAP);
    expect(read('records')).toBe(
      'promoted COD-7 agent:ready on a written plan\n'
    );
    expect(read('notices')).toBe(
      'info plan COD-7: agent:ready on a written plan, promoted to agent:planned\n'
    );
  });

  it('only swaps when the comment already landed', () => {
    const result = run([approval]);
    expect(result.stdout).toContain('rc=0');
    expect(read('calls').trim()).toBe(SWAP);
    expect(read('records')).toBe(
      'promoted COD-7 agent:ready on a written plan\n'
    );
  });

  it('skips the swap when the comment fails', () => {
    const result = run([], undefined, { errors: [{ message: 'nope' }] });
    expect(result.stdout).toContain('rc=0');
    expect(read('calls')).not.toContain('swap');
    expect(read('records')).toBe(
      'warn COD-7 promote: approval comment failed\n'
    );
    expect(read('notes')).toContain(
      'warn: promote: COD-7 comment failed ("nope")'
    );
    expect(read('notices')).toBe('');
  });

  it('leaves a ticket a session claimed since the read', () => {
    const result = run([], undefined, undefined, {
      data: { issue: { labels: { nodes: [{ name: 'agent:working' }] } } }
    });
    expect(result.stdout).toContain('rc=0');
    expect(read('calls')).toBe('');
    expect(read('records')).toBe('');
    expect(read('notes')).toContain(
      'promote: COD-7 skipped, no longer agent:ready alone'
    );
  });

  it('only warns when the swap fails', () => {
    const result = run([approval], { errors: [{ message: 'nope' }] });
    expect(result.stdout).toContain('rc=0');
    expect(read('records')).toBe('warn COD-7 promote: label swap failed\n');
    expect(read('notes')).toContain('warn: promote: COD-7 failed ("nope")');
    expect(read('notices')).toBe('');
  });
});

describe('run.sh watch_prs', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  const cutFn = (name: string) =>
    SCRIPT.slice(
      SCRIPT.indexOf(`${name}() {`),
      SCRIPT.indexOf('\n}\n', SCRIPT.indexOf(`${name}() {`)) + 3
    );
  const source = [
    cutFn('hold_list_warn'),
    cutFn('read_rules'),
    cutFn('pr_capabilities'),
    cutFn('guard_held_note'),
    cutFn('watch_prs')
  ].join('\n');
  requireTools('zsh', 'jq');
  let root: string;

  const ticket = {
    identifier: 'COD-5',
    labels: { nodes: [{ name: 'agent:working' }] },
    description: null as string | null,
    attachments: {
      nodes: [
        {
          url: 'https://github.com/codeware-sthlm/cdwr/pull/754',
          createdAt: '2026-01-01T00:00:00Z'
        }
      ]
    }
  };

  // Runs watch_prs with a fake Linear and a GraphQL answer for the PR. Each page answers the
  // cursor of the one before it (the first answers no cursor); a page given as `null` is a
  // Linear error.
  const run = (
    headRefName: string,
    pages: ((typeof ticket)[] | null)[] = [[ticket]],
    more = false,
    opts: { pr?: Record<string, unknown>; noHolds?: boolean } = {}
  ) => {
    pages.forEach((nodes, i) =>
      writeFileSync(
        join(root, `page-${i + 1}.json`),
        JSON.stringify(
          nodes === null
            ? { errors: [{ message: 'boom' }] }
            : {
                data: {
                  issues: {
                    pageInfo: {
                      hasNextPage: more || i < pages.length - 1,
                      endCursor: String(i + 2)
                    },
                    nodes
                  }
                }
              }
        )
      )
    );
    writeFileSync(
      join(root, 'pr.json'),
      JSON.stringify({
        headRefName,
        state: 'OPEN',
        mergedAt: null,
        mergeable: 'MERGEABLE',
        reviewThreads: { nodes: [] },
        commits: { nodes: [] },
        ...opts.pr
      })
    );
    // No rules that name a path, unless the test wrote its own
    if (!existsSync(join(root, 'rules.json'))) {
      writeFileSync(join(root, 'rules.json'), '[]');
    }
    const script = [
      `ROOT="${root}"; HOME_DIR="${root}"; OTHER_REPOS='[]'; WATCHED=w; WATCH_LABELS=l; PR_QUERY=q`,
      // The real hold list, or a directory with none
      `WATCH_DIR="${opts.noHolds ? root : DIR}"`,
      // The merge: one line per call; it fails with a reason while act-fail exists
      'desk_pr_act() { print -r -- "$*" >> "$ROOT/act"; [[ -f "$ROOT/act-fail" ]] || return 0; print -r -- "GitHub said no"; return 1; }',
      // The deploy read has its own spec; here it prints the deploy in the file, if any
      'read_deploy() { [[ -f "$ROOT/deploy" ]] && cat "$ROOT/deploy"; return 0; }',
      // The own events: one JSON line per call
      'own_event() { print -r -- "$1" >> "$ROOT/events"; }',
      `note() { print -r -- "$*" >> "$ROOT/notes"; }`,
      `record() { print -r -- "$*" >> "$ROOT/records"; }`,
      `notice() { print -r -- "$*" >> "$ROOT/notices"; }`,
      `watch() { jq -L "${DIR}" "$@"; }`,
      'watch_err() { :; }',
      'gh_identity_or_note() { :; }',
      // Main's branch rules from rules.json, one line per read; every other read is the PR
      'gh_read() { if [[ "$*" == *rules/branches/main* ]]; then print read >> "$ROOT/rules-reads"; cat "$ROOT/rules.json"; elif [[ "$*" == *pulls/*/files* ]]; then cat "$ROOT/files-out"; [[ ! -f "$ROOT/files-fail" ]]; else cat "$ROOT/pr.json"; fi; }',
      'relabel_merged() { print -r -- "$*" >> "$ROOT/relabels"; }',
      // The drops have their own spec
      'drop_pass() { :; }',
      // The area events: one JSON line per call
      'area_event() { print -r -- "$1" >> "$ROOT/area-events"; [[ ! -f "$ROOT/area-fail" ]]; }',
      'area_remember() { print -r -- "$*" >> "$ROOT/area-remembered"; }',
      // The drift note has its own spec; here it records the drift it was given
      'ruleset_drift_note() { print -r -- "$1" >> "$ROOT/drift"; }',
      // The request: one line per call; it fails with a reason while copilot-fail exists
      'copilot_request() { print -r -- "$1" >> "$ROOT/copilot"; [[ -f "$ROOT/copilot-fail" ]] || return 0; print -r -- "no Copilot seat"; return 1; }',
      `linear() { [[ "$1" == l ]] && { print -r -- '{"data":{"issueLabels":{"nodes":[]}}}'; return 0; }; cat "$ROOT/page-$(jq -r '.after // "1"' <<<"$2").json"; }`,
      source,
      // The capability diff has its own describe below; here it reads unchanged, one line per call
      'pr_capabilities() { print -r -- "$*" >> "$ROOT/caps-calls"; [[ -f "$ROOT/caps-fail" ]] && return 1; if [[ -f "$ROOT/caps-out" ]]; then cat "$ROOT/caps-out"; else print -r -- \'{"widened":[],"narrowed":[],"unchanged":true}\'; fi; }',
      // The desk's guard config has its own read; here it is guard-out, or empty, one line per call,
      // and unread while guard-fail exists
      'guard_config() { print read >> "$ROOT/guard-reads"; [[ -f "$ROOT/guard-fail" ]] && return 1; if [[ -f "$ROOT/guard-out" ]]; then cat "$ROOT/guard-out"; else print -r -- \'{"holds":[],"areas":[]}\'; fi; }',
      'check=false',
      'watch_prs; print -r -- "rc=$?"'
    ].join('\n');
    return spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
  };
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'watch-prs-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('asks for the head branch name of the PR', () => {
    expect(SCRIPT).toContain('headRefName');
  });

  it('watches a ticket whose PR is not Renovate’s', () => {
    const result = run('feature/cod-5');
    expect(result.stdout).toContain('rc=0');
    expect(Object.keys(JSON.parse(read('watch.json')))).toEqual(['COD-5']);
  });

  it('skips a ticket whose attached PR is a renovate/ branch', () => {
    const result = run('renovate/zod-4.x');
    expect(result.stdout).toContain('rc=0');
    expect(JSON.parse(read('watch.json'))).toEqual({});
    expect(read('notices')).toBe('');
    expect(read('relabels')).toBe('');
    expect(read('records')).toBe('');
  });

  it('drops a cached entry for a ticket whose attached PR is Renovate’s', () => {
    writeFileSync(
      join(root, 'watch.json'),
      JSON.stringify({ 'COD-5': { pr: 754, state: 'conflicting' } })
    );
    const result = run('renovate/zod-4.x');
    expect(result.stdout).toContain('rc=0');
    expect(JSON.parse(read('watch.json'))).toEqual({});
  });

  it('reads the ticket’s own PR when its newest attached PR is the revert PR the watch opened', () => {
    writeFileSync(
      join(root, 'watch.json'),
      JSON.stringify({
        'COD-5': {
          pr: 700,
          state: 'open',
          removedAt: null,
          revert: { pr: 754, branch: 'revert-cod-5-cafe123' }
        }
      })
    );
    const result = run('feature/cod-5');
    expect(result.stdout).toContain('rc=0');
    const entry = JSON.parse(read('watch.json'))['COD-5'];
    expect(entry.pr).toBe(700);
    expect(entry.revert).toEqual({ pr: 754, branch: 'revert-cod-5-cafe123' });
  });

  const tickets = (...ids: number[]) =>
    ids.map((n) => ({ ...ticket, identifier: `COD-${n}` }));

  describe('the paths that need Håkan’s review', () => {
    const rules = [
      {
        type: 'pull_request',
        parameters: {
          required_reviewers: [{ file_patterns: ['apps/agent-host/**'] }]
        }
      }
    ];
    const files = {
      nodes: [{ path: 'apps/agent-host/entrypoint.sh' }, { path: 'README.md' }]
    };
    const entries = () =>
      Object.values(JSON.parse(read('watch.json'))) as {
        reviewPaths: unknown;
        reviewNeeded: unknown;
      }[];

    it('reads main’s rules once a run and stores the matched paths', () => {
      writeFileSync(join(root, 'rules.json'), JSON.stringify(rules));
      const result = run('feature/cod-5', [tickets(5, 6)], false, {
        pr: { reviewDecision: 'REVIEW_REQUIRED', files }
      });
      expect(result.stdout).toContain('rc=0');
      expect(read('rules-reads').split('\n').filter(Boolean)).toHaveLength(1);
      expect(entries().map((e) => e.reviewPaths)).toEqual([
        ['apps/agent-host/entrypoint.sh'],
        ['apps/agent-host/entrypoint.sh']
      ]);
      expect(entries().map((e) => e.reviewNeeded)).toEqual([true, true]);
    });

    it('reads the rules whatever the review decision says', () => {
      writeFileSync(join(root, 'rules.json'), JSON.stringify(rules));
      run('feature/cod-5', [[ticket]], false, {
        pr: { reviewDecision: null, files }
      });
      expect(read('rules-reads').split('\n').filter(Boolean)).toHaveLength(1);
      expect(entries().map((e) => e.reviewPaths)).toEqual([
        ['apps/agent-host/entrypoint.sh']
      ]);
      expect(entries().map((e) => e.reviewNeeded)).toEqual([true]);
    });

    it('needs no review once a person approved', () => {
      writeFileSync(join(root, 'rules.json'), JSON.stringify(rules));
      run('feature/cod-5', [[ticket]], false, {
        pr: {
          reviewDecision: 'APPROVED',
          headRefOid: 'h9',
          files,
          latestReviews: {
            nodes: [
              {
                state: 'APPROVED',
                commit: { oid: 'h9' },
                author: { __typename: 'User' }
              }
            ]
          }
        }
      });
      expect(entries().map((e) => e.reviewNeeded)).toEqual([false]);
    });

    it('notes rules it could not read and stores no paths', () => {
      // An error page instead of JSON: kept out of --argjson, which would fail every PR after it
      writeFileSync(join(root, 'rules.json'), '<html>busy</html>');
      const result = run('feature/cod-5', [tickets(5, 6)], false, {
        pr: { reviewDecision: 'REVIEW_REQUIRED', files }
      });
      expect(result.stdout).toContain('rc=0');
      expect(read('notes')).toContain("main's branch rules were not read");
      expect(read('notes')).not.toContain('watch.jq failed');
      expect(entries().map((e) => e.reviewPaths)).toEqual([null, null]);
      expect(entries().map((e) => e.reviewNeeded)).toEqual([false, false]);
    });
  });

  describe('the ruleset against the hold list', () => {
    it('checks the drift once a run, with a PR or without', () => {
      run('feature/cod-5', [tickets(5, 6)]);
      expect(read('drift').split('\n').filter(Boolean)).toHaveLength(1);
      // Only the ruleset lines, never a hold glob without the mark
      expect(JSON.parse(read('drift')).missing).toEqual([
        '.claude/settings*.json',
        'tools/cdwr/agent-queue/guard.jq',
        'tools/cdwr/agent-queue/hold-paths.txt',
        'tools/cdwr/agent-queue/implement.sh'
      ]);
      rmSync(join(root, 'drift'));
      rmSync(join(root, 'rules-reads'));
      run('feature/cod-5', [[]]);
      expect(read('drift').split('\n').filter(Boolean)).toHaveLength(1);
      expect(read('rules-reads').split('\n').filter(Boolean)).toHaveLength(1);
    });

    it('marks the drift unread with rules it could not read', () => {
      writeFileSync(join(root, 'rules.json'), '<html>busy</html>');
      run('feature/cod-5', [[]]);
      expect(read('drift')).toBe('null\n');
      expect(read('notes')).toContain('the ruleset drift not checked');
    });

    it('marks the drift unread without a hold list', () => {
      run('feature/cod-5', [[ticket]], false, { noHolds: true });
      expect(read('drift')).toBe('null\n');
    });
  });

  it('watches the tickets of every page, with no warn', () => {
    const result = run('feature/cod-5', [tickets(5), tickets(6)]);
    expect(result.stdout).toContain('rc=0');
    expect(Object.keys(JSON.parse(read('watch.json'))).sort()).toEqual([
      'COD-5',
      'COD-6'
    ]);
    expect(read('records')).toBe('');
    expect(read('notes')).toBe('');
    expect(existsSync(join(root, 'watch-pages.jsonl'))).toBe(false);
  });

  it('watches a ticket on two pages once', () => {
    const result = run('feature/cod-5', [tickets(5, 6), tickets(6)]);
    expect(result.stdout).toContain('rc=0');
    expect(Object.keys(JSON.parse(read('watch.json'))).sort()).toEqual([
      'COD-5',
      'COD-6'
    ]);
  });

  it('warns once when more than 5 pages remain', () => {
    const result = run(
      'feature/cod-5',
      [1, 2, 3, 4, 5].map((n) => tickets(n)),
      true
    );
    expect(result.stdout).toContain('rc=0');
    expect(Object.keys(JSON.parse(read('watch.json')))).toHaveLength(5);
    expect(read('records')).toBe('warn  watch: page limit reached\n');
  });

  describe('Copilot request for a ticket parked on Copilot', () => {
    const parkedTicket = (wait = 'copilot', pr = 754) => ({
      ...ticket,
      description: `Status\n\n**Next:** Waiting: ${wait} · PR #${pr} · since 2026-01-01T00:00Z\n`
    });
    const entry = () => JSON.parse(read('watch.json'))['COD-5'];

    it('asks once and stores the request', () => {
      const result = run('feature/cod-5', [[parkedTicket()]]);
      expect(result.stdout).toContain('rc=0');
      expect(read('copilot')).toBe('754\n');
      expect(entry().copilotAsked).toMatchObject({ ok: true, why: null });
      expect(entry().copilotAsked.at).toMatch(/^\d{4}-\d\d-\d\dT/);
      expect(entry().copilot).toBe('requested');
      expect(read('notices')).toBe('');
    });

    it('stores a failure and notices it once', () => {
      writeFileSync(join(root, 'copilot-fail'), '');
      const result = run('feature/cod-5', [[parkedTicket()]]);
      expect(result.stdout).toContain('rc=0');
      expect(read('copilot')).toBe('754\n');
      expect(entry().copilotAsked).toMatchObject({
        ok: false,
        why: 'no Copilot seat'
      });
      expect(entry().copilot).toBe('none');
      expect(read('notices')).toBe(
        'action watch COD-5: could not request Copilot on PR 754: no Copilot seat\n'
      );
    });

    it('does not ask again on the next tick', () => {
      run('feature/cod-5', [[parkedTicket()]]);
      const first = entry().copilotAsked;
      const result = run('feature/cod-5', [[parkedTicket()]]);
      expect(result.stdout).toContain('rc=0');
      expect(read('copilot')).toBe('754\n');
      expect(entry().copilotAsked).toEqual(first);
    });

    it('does not ask again after a failed try', () => {
      writeFileSync(join(root, 'copilot-fail'), '');
      run('feature/cod-5', [[parkedTicket()]]);
      run('feature/cod-5', [[parkedTicket()]]);
      expect(read('copilot')).toBe('754\n');
      expect(read('notices').split('\n').filter(Boolean)).toHaveLength(1);
    });

    it('does not ask for a ticket parked on CI', () => {
      run('feature/cod-5', [[parkedTicket('CI')]]);
      expect(read('copilot')).toBe('');
      expect(entry()).not.toHaveProperty('copilotAsked');
    });

    it('does not ask for a ticket that is not parked', () => {
      run('feature/cod-5');
      expect(read('copilot')).toBe('');
    });
  });

  describe('merging on its own', () => {
    const readyTicket = {
      ...ticket,
      labels: { nodes: [{ name: 'agent:review' }] },
      comments: {
        nodes: [
          {
            body: '**Agent: PR ready**\n\nCode review: clean\nMerge: merging on its own: no hold path',
            createdAt: '2026-01-02T00:00:00Z'
          }
        ]
      }
    };
    const greenPr = (path = 'docs/guide.md') => ({
      id: 'PR_node',
      headRefOid: 'abc123',
      isDraft: false,
      mergeQueueEntry: null,
      commits: {
        nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }]
      },
      files: { pageInfo: { hasNextPage: false }, nodes: [{ path }] }
    });
    const entry = () => JSON.parse(read('watch.json'))['COD-5'];

    describe('the areas of a merged PR', () => {
      const merged = (more = false) => ({
        ...greenPr(),
        state: 'MERGED',
        mergedAt: '2026-12-01T00:00:00Z',
        files: {
          pageInfo: { hasNextPage: more },
          nodes: [{ path: 'apps/cms/a.ts' }]
        }
      });

      it('reads the files over REST when GitHub has more pages', () => {
        writeFileSync(join(root, 'files-out'), 'apps/desk/a.ts\nREADME.md\n');
        run('feature/cod-5', [[readyTicket]], false, { pr: merged(true) });
        expect(entry().areas).toEqual(['desk']);
      });

      it('leaves the areas unread when the REST pagination fails partway', () => {
        writeFileSync(join(root, 'files-out'), 'apps/desk/a.ts\n');
        writeFileSync(join(root, 'files-fail'), '');
        run('feature/cod-5', [[readyTicket]], false, { pr: merged(true) });
        expect(entry()).not.toHaveProperty('areas');
        expect(read('area-events')).toBe('');
        expect(read('notes')).toContain('the files of PR #754 were not read');
      });

      it('keeps the areas when every event was kept', () => {
        run('feature/cod-5', [[readyTicket]], false, { pr: merged() });
        expect(entry().areas).toEqual(['cms']);
        expect(read('area-remembered')).toBe('COD-5 754 ["cms"]\n');
      });

      it('drops the areas when an event was not kept, so the next tick sends them again', () => {
        writeFileSync(join(root, 'area-fail'), '');
        run('feature/cod-5', [[readyTicket]], false, { pr: merged() });
        expect(entry()).not.toHaveProperty('areas');
        expect(read('area-events')).not.toBe('');
        expect(read('area-remembered')).toBe('');
      });
    });

    it('enqueues with the node id and head oid it read, and records it', () => {
      const result = run('feature/cod-5', [[readyTicket]], false, {
        pr: greenPr()
      });
      expect(result.stdout).toContain('rc=0');
      expect(read('act')).toBe('merge 754 PR_node abc123\n');
      expect(read('records')).toBe('auto-merge COD-5 PR 754 enqueued\n');
      expect(read('notices')).toBe(
        'info watch COD-5: PR 754 merging on its own\n'
      );
      expect(entry().autoMerge).toMatchObject({ tries: 1, oid: 'abc123' });
      expect(entry().autoMerge).not.toHaveProperty('failed');
    });

    it('reads the capability diff of the head GitHub reported', () => {
      run('feature/cod-5', [[readyTicket]], false, { pr: greenPr() });
      expect(read('caps-calls')).toBe('754 abc123\n');
    });

    it('does not read it for a ticket that is not agent:review, or a PR that is not open', () => {
      run(
        'feature/cod-5',
        [[{ ...readyTicket, labels: { nodes: [] } }]],
        false,
        {
          pr: greenPr()
        }
      );
      run('feature/cod-5', [[readyTicket]], false, {
        pr: { ...greenPr(), state: 'MERGED' }
      });
      expect(read('caps-calls')).toBe('');
    });

    it('does not enqueue a PR that widens the capabilities', () => {
      writeFileSync(
        join(root, 'caps-out'),
        '{"widened":["Bash(rm:*)"],"narrowed":[],"unchanged":false}'
      );
      run('feature/cod-5', [[readyTicket]], false, { pr: greenPr() });
      expect(read('act')).toBe('');
      expect(entry()).not.toHaveProperty('autoMerge');
    });

    it('does not enqueue while the capability diff is unread', () => {
      writeFileSync(join(root, 'caps-fail'), '');
      run('feature/cod-5', [[readyTicket]], false, { pr: greenPr() });
      expect(read('act')).toBe('');
    });

    it('does not enqueue a PR on a hold path', () => {
      run('feature/cod-5', [[readyTicket]], false, {
        pr: greenPr('libs/shared/util/csp/src/index.ts')
      });
      expect(read('act')).toBe('');
      expect(entry()).not.toHaveProperty('autoMerge');
    });

    it('stores the failure and notices it', () => {
      writeFileSync(join(root, 'act-fail'), '');
      const result = run('feature/cod-5', [[readyTicket]], false, {
        pr: greenPr()
      });
      expect(result.stdout).toContain('rc=0');
      expect(read('act')).toBe('merge 754 PR_node abc123\n');
      expect(read('records')).toBe('');
      expect(read('notices')).toBe(
        'action watch COD-5: PR 754 could not join the merge queue: GitHub said no\n'
      );
      expect(entry().autoMerge).toMatchObject({
        failed: true,
        oid: 'abc123',
        // A refused enqueue is no try: the PR never joined the queue
        tries: 0
      });
    });

    it('does not try the failed head again', () => {
      writeFileSync(join(root, 'act-fail'), '');
      run('feature/cod-5', [[readyTicket]], false, { pr: greenPr() });
      run('feature/cod-5', [[readyTicket]], false, { pr: greenPr() });
      expect(read('act').split('\n').filter(Boolean)).toHaveLength(1);
    });

    it('enqueues nothing without a hold list', () => {
      const result = run('feature/cod-5', [[readyTicket]], false, {
        pr: greenPr(),
        noHolds: true
      });
      expect(result.stdout).toContain('rc=0');
      expect(read('act')).toBe('');
      expect(read('notes')).toContain('hold-paths.txt not read');
      expect(read('records')).toBe('warn  watch: hold-paths.txt not read\n');
      expect(entry()).not.toHaveProperty('autoMerge');
    });

    describe('the desk guard config', () => {
      const deskHold = {
        holds: [
          {
            glob: 'docs/**',
            reason: 'docs wait for Håkan',
            actor: 'hakan',
            at: '2026-12-02T00:00:00Z'
          }
        ],
        areas: []
      };
      const held = () => JSON.parse(read('guard-held.json'));

      it('reads the config once a run and merges when it adds nothing', () => {
        run(
          'feature/cod-5',
          [[readyTicket, { ...readyTicket, identifier: 'COD-6' }]],
          false,
          {
            pr: greenPr()
          }
        );
        expect(read('guard-reads').split('\n').filter(Boolean)).toHaveLength(1);
        expect(read('act')).toBe(
          'merge 754 PR_node abc123\nmerge 754 PR_node abc123\n'
        );
        expect(existsSync(join(root, 'guard-held.json'))).toBe(false);
      });

      it('holds a PR on a hold the desk added, and keeps it in guard-held.json', () => {
        writeFileSync(join(root, 'guard-out'), JSON.stringify(deskHold));
        run('feature/cod-5', [[readyTicket]], false, { pr: greenPr() });
        expect(read('act')).toBe('');
        expect(held()).toHaveLength(1);
        expect(held()[0]).toMatchObject({
          ticket: 'COD-5',
          pr: 754,
          widened: []
        });
        expect(held()[0].reason).toContain('desk: ');
        expect(held()[0].at).toMatch(/^\d{4}-\d\d-\d\dT/);
      });

      it('holds every merge with a null config, notes it, and keeps no held PR for it', () => {
        writeFileSync(join(root, 'guard-fail'), '');
        const result = run('feature/cod-5', [[readyTicket]], false, {
          pr: greenPr()
        });
        expect(result.stdout).toContain('rc=0');
        expect(read('act')).toBe('');
        expect(read('notes')).toContain(
          'warn: watch: the guard config was not read, no PR merges on its own'
        );
        // A read that failed is transient, not a hold of the PR's own
        expect(existsSync(join(root, 'guard-held.json'))).toBe(false);
      });

      it('notes the same hold once, and keeps the 20 newest', () => {
        writeFileSync(join(root, 'guard-out'), JSON.stringify(deskHold));
        const old = Array.from({ length: 20 }, (_, i) => ({
          ticket: `COD-${100 + i}`,
          pr: 100 + i,
          title: null,
          at: '2026-12-01T00:00:00Z',
          reason: 'old',
          widened: []
        }));
        writeFileSync(join(root, 'guard-held.json'), JSON.stringify(old));
        run('feature/cod-5', [[readyTicket]], false, { pr: greenPr() });
        run('feature/cod-5', [[readyTicket]], false, { pr: greenPr() });
        expect(held()).toHaveLength(20);
        expect(held()[0].pr).toBe(754);
        expect(held()[1].pr).toBe(100);
        expect(held().map((h: { pr: number }) => h.pr)).not.toContain(119);
      });

      it('writes nothing in a check run', () => {
        expect(SCRIPT).toMatch(
          /guard_held_note\(\) \{[\s\S]*?\$check && return 0/
        );
      });
    });

    it('stores the deploy the read prints', () => {
      writeFileSync(
        join(root, 'deploy'),
        '{"state":"success","run":"https://github.com/r/1","at":"2026-01-03T00:00:00Z"}'
      );
      run('feature/cod-5', [[readyTicket]], false, { pr: greenPr() });
      expect(entry().deploy).toEqual({
        state: 'success',
        run: 'https://github.com/r/1',
        at: '2026-01-03T00:00:00Z'
      });
    });

    const events = () =>
      read('events')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l));

    it('writes the deploy event once for a newly settled read', () => {
      writeFileSync(
        join(root, 'deploy'),
        '{"state":"failure","run":"https://github.com/r/1","at":"2026-01-03T00:00:00Z"}'
      );
      run('feature/cod-5', [[readyTicket]], false, { pr: greenPr() });
      expect(events()).toMatchObject([
        { event_id: 'deploy:COD-5:754', kind: 'deploy', result: 'failure' }
      ]);
    });

    it('writes the :recovered event for a deploy that recovered', () => {
      writeFileSync(
        join(root, 'deploy'),
        '{"state":"success","run":"https://github.com/r/1","at":"2026-01-03T00:00:00Z","checkedAt":"2026-01-03T00:00:00Z","recovered":"failure"}'
      );
      run('feature/cod-5', [[readyTicket]], false, { pr: greenPr() });
      expect(events()).toMatchObject([
        {
          event_id: 'deploy:COD-5:754:recovered',
          kind: 'deploy',
          ticket: 'COD-5',
          result: 'success',
          reason: 'recovered from failure'
        }
      ]);
      expect(entry().deploy).toMatchObject({
        state: 'success',
        recovered: 'failure'
      });
    });

    it('names the later deploy in the :recovered event when the deploy has via', () => {
      writeFileSync(
        join(root, 'deploy'),
        '{"state":"success","run":"https://github.com/r/2","at":"2026-01-03T00:00:00Z","checkedAt":"2026-01-03T00:00:00Z","recovered":"failure","via":{"sha":"beef4567890abcdef","run":"https://github.com/r/2"}}'
      );
      run('feature/cod-5', [[readyTicket]], false, { pr: greenPr() });
      expect(events()).toMatchObject([
        {
          event_id: 'deploy:COD-5:754:recovered',
          result: 'success',
          reason: 'recovered from failure by a later deploy of beef456'
        }
      ]);
    });

    it('writes no event for a re-read that only stamped checkedAt', () => {
      writeFileSync(
        join(root, 'deploy'),
        '{"state":"failure","at":"2026-01-03T00:00:00Z","checkedAt":"2026-01-03T01:00:00Z"}'
      );
      run('feature/cod-5', [[readyTicket]], false, { pr: greenPr() });
      expect(events()).toEqual([]);
      expect(entry().deploy.checkedAt).toBe('2026-01-03T01:00:00Z');
    });
  });

  it('fails on a Linear error past the first page, leaving watch.json as it was', () => {
    const before = JSON.stringify({ 'COD-9': { pr: 1, state: 'open' } });
    writeFileSync(join(root, 'watch.json'), before);
    const result = run('feature/cod-5', [tickets(5), null]);
    expect(result.stdout).toContain('Linear error "boom"');
    expect(result.stdout).toContain('rc=1');
    expect(read('watch.json')).toBe(before);
  });
});

describe('run.sh pr_capabilities', () => {
  const cutFn = (name: string) =>
    SCRIPT.slice(
      SCRIPT.indexOf(`${name}() {`),
      SCRIPT.indexOf('\n}\n', SCRIPT.indexOf(`${name}() {`)) + 3
    );
  requireTools('zsh', 'jq');
  const OID = 'a'.repeat(40);
  const OK = '{"widened":["x"],"narrowed":[],"unchanged":false}';
  const BASE = 'c'.repeat(40);
  let root: string;

  // A fake git and an installed capabilities.sh; `git` calls and the script's arguments are logged.
  // fetch-fail, head (the oid the PR ref resolves to) and script-out/script-fail steer them.
  const run = (
    oid = OID,
    jq: string | null = 'def cap_diff: 1;',
    base = BASE
  ) => {
    mkdirSync(join(root, 'w'), { recursive: true });
    writeFileSync(
      join(root, 'w', 'capabilities.sh'),
      [
        '#!/bin/zsh',
        'print -r -- "$*" >> "$ROOT/script-calls"',
        '[[ -f "$ROOT/script-fail" ]] && exit 1',
        'cat "$ROOT/script-out"'
      ].join('\n'),
      { mode: 0o755 }
    );
    if (jq) writeFileSync(join(root, 'w', 'capabilities.jq'), jq);
    const script = [
      `ROOT="${root}"; HOME_DIR="${root}"; WATCH_DIR="${root}/w"; REPO="${root}/repo"; BASE="${base}"`,
      `note() { print -r -- "$*" >> "$ROOT/notes"; }`,
      `git() {
        print -r -- "$*" >> "$ROOT/git-calls"
        case "$3" in
          fetch) [[ -f "$ROOT/fetch-fail" ]] && return 1; return 0 ;;
          rev-parse) cat "$ROOT/head" ;;
          merge-base) print -r -- "$BASE" ;;
          update-ref) return 0 ;;
        esac
      }`,
      cutFn('capabilities_hash'),
      cutFn('pr_capabilities'),
      `pr_capabilities 754 "${oid}"; print -r -- "rc=$?"`
    ].join('\n');
    return spawnSync('zsh', ['-c', script], {
      encoding: 'utf8',
      env: { ...process.env, ROOT: root }
    });
  };
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  // The first 12 hex of the sha256 over the installed capabilities.sh and capabilities.jq
  const hashOf = () =>
    createHash('sha256')
      .update(read('w/capabilities.sh') + read('w/capabilities.jq'))
      .digest('hex')
      .slice(0, 12);
  const cached = (base = BASE) => `caps/754-${OID}-${base}-${hashOf()}.json`;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'pr-caps-'));
    writeFileSync(join(root, 'head'), OID);
    writeFileSync(join(root, 'script-out'), OK);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('runs the installed script on the merge base and the head, and caches the answer per head', () => {
    const result = run();
    expect(result.stdout).toBe(`${OK}\nrc=0\n`);
    expect(read('script-calls')).toBe(`-C ${root}/repo ${BASE} ${OID}\n`);
    expect(read('git-calls')).toContain(
      `fetch -q origin main +refs/pull/754/head:refs/cdwr/pr/754`
    );
    expect(read(cached())).toBe(`${OK}\n`);
    expect(read('notes')).toBe('');
  });

  it('answers from the cache without running the script, after fetching main for the base', () => {
    run();
    for (const log of ['git-calls', 'script-calls'])
      writeFileSync(join(root, log), '');
    const result = run();
    expect(result.stdout).toBe(`${OK}\nrc=0\n`);
    expect(read('git-calls')).toContain('fetch -q origin main');
    expect(read('script-calls')).toBe('');
  });

  it('reads again for another merge base, under a key of its own', () => {
    run();
    writeFileSync(join(root, 'script-calls'), '');
    const other = 'd'.repeat(40);
    const result = run(OID, 'def cap_diff: 1;', other);
    expect(result.stdout).toBe(`${OK}\nrc=0\n`);
    expect(read('script-calls')).toBe(`-C ${root}/repo ${other} ${OID}\n`);
    expect(read(cached())).toBe(`${OK}\n`);
    expect(read(cached(other))).toBe(`${OK}\n`);
  });

  it.each([
    [
      'widened holds a number',
      '{"widened":[1],"narrowed":[],"unchanged":false}'
    ],
    ['narrowed is missing', '{"widened":[],"unchanged":true}'],
    ['unchanged is a string', '{"widened":[],"narrowed":[],"unchanged":"yes"}'],
    ['it is an array', '[]']
  ])('does not trust a cached answer when %s', (_, bad) => {
    run();
    writeFileSync(join(root, cached()), `${bad}\n`);
    writeFileSync(join(root, 'script-calls'), '');
    const result = run();
    expect(result.stdout).toBe(`${OK}\nrc=0\n`);
    expect(read('script-calls')).not.toBe('');
    expect(read(cached())).toBe(`${OK}\n`);
  });

  it('reads again when the installed capabilities.jq changed, under a key of its own', () => {
    run();
    const first = cached();
    writeFileSync(join(root, 'script-calls'), '');
    const result = run(OID, 'def cap_diff: 2;');
    expect(result.stdout).toBe(`${OK}\nrc=0\n`);
    expect(read('script-calls')).not.toBe('');
    expect(cached()).not.toBe(first);
    expect(read(first)).toBe(`${OK}\n`);
    expect(read(cached())).toBe(`${OK}\n`);
  });

  it('still computes, and caches nothing, when it cannot hash the installed files', () => {
    const result = run(OID, null);
    expect(result.stdout).toBe(`${OK}\nrc=0\n`);
    expect(read('script-calls')).not.toBe('');
    expect(existsSync(join(root, 'caps'))).toBe(true);
    expect(readdirSync(join(root, 'caps'))).toEqual([]);
  });

  it.each([
    ['the fetch fails', () => writeFileSync(join(root, 'fetch-fail'), '')],
    [
      'the fetched head is not the one GitHub reported',
      () => writeFileSync(join(root, 'head'), 'b'.repeat(40))
    ],
    ['the script fails', () => writeFileSync(join(root, 'script-fail'), '')],
    [
      'the script prints something else',
      () => writeFileSync(join(root, 'script-out'), '{"widened":"x"}')
    ],
    [
      'the script prints a shape that is not the whole diff',
      () =>
        writeFileSync(
          join(root, 'script-out'),
          '{"widened":[1],"narrowed":[],"unchanged":false}'
        )
    ],
    [
      'the script leaves out unchanged',
      () =>
        writeFileSync(join(root, 'script-out'), '{"widened":[],"narrowed":[]}')
    ],
    [
      'the script prints nothing',
      () => writeFileSync(join(root, 'script-out'), '')
    ]
  ])('reads nothing, warns and caches nothing when %s', (_, setup) => {
    setup();
    const result = run();
    expect(result.stdout).toBe('rc=1\n');
    expect(read('notes')).toBe(
      'warn: watch: capability diff of PR #754 not read\n'
    );
    expect(existsSync(join(root, cached()))).toBe(false);
  });

  it('reads nothing for an oid that is not a full commit hash', () => {
    const result = run('abc123');
    expect(result.stdout).toBe('rc=1\n');
    expect(read('git-calls')).toBe('');
    expect(read('notes')).toContain('not read');
  });
});

describe('run.sh read_deploy', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  const cutFn = (name: string) =>
    SCRIPT.slice(
      SCRIPT.indexOf(`${name}() {`),
      SCRIPT.indexOf('\n}\n', SCRIPT.indexOf(`${name}() {`)) + 3
    );
  const source = [
    cutFn('deploy_warn'),
    cutFn('deploy_of'),
    cutFn('later_deploy'),
    cutFn('read_deploy')
  ].join('\n');
  requireTools('zsh', 'jq');
  let root: string;
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  const put = (name: string, value: unknown) =>
    writeFileSync(join(root, name), JSON.stringify(value));

  const merged = {
    pr: 754,
    state: 'merged',
    mergeCommit: 'cafe123',
    mergedAt: new Date(Date.now() - 600_000).toISOString(),
    autoMerge: { tries: 1 }
  };
  const run = (
    entry: unknown,
    runs: unknown[],
    notes: unknown[] = [],
    allRuns: unknown[] = [],
    // later: the successful runs of the later-deploys list ('fail' fails the read); contains: the
    // heads that contain the merge commit; files: answers by name, allruns-<sha>, jobs-<run id>,
    // annotations-<job id>
    opts: {
      later?: unknown[] | 'fail';
      contains?: string[];
      unknown?: string[];
      files?: Record<string, unknown>;
    } = {}
  ) => {
    // The one list holds the Fly Deployment runs and every other push run of the commit
    put('allruns.json', {
      workflow_runs: [
        ...runs.map((r) => ({
          event: 'push',
          ...(r as object),
          name: 'Fly Deployment',
          path: '.github/workflows/fly-deployment.yml'
        })),
        ...allRuns
      ]
    });
    put('jobs.json', { jobs: [{ id: 11 }, { id: 12 }] });
    put('annotations.json', notes);
    if (opts.later === 'fail') writeFileSync(join(root, 'later-fail'), '');
    else if (opts.later) put('later.json', { workflow_runs: opts.later });
    writeFileSync(join(root, 'contains'), (opts.contains ?? []).join('\n'));
    if (opts.unknown)
      writeFileSync(join(root, 'unknown'), opts.unknown.join('\n'));
    for (const [name, value] of Object.entries(opts.files ?? {})) {
      put(name, value);
    }
    const script = [
      `ROOT="${root}"; HOME_DIR="${root}"; REPO="${root}/repo"`,
      `note() { print -r -- "$*" >> "$ROOT/notes"; }`,
      `record() { print -r -- "$*" >> "$ROOT/records"; }`,
      `watch() { jq -L "${DIR}" "$@"; }`,
      'watch_err() { :; }',
      // Every read is logged; the answer is by URL, and gh-fail makes the run list fail. A commit,
      // a run or a job with a file of its own gets that answer
      'gh_read() { print -r -- "$3" >> "$ROOT/calls"; local k f; case "$3" in',
      '*fly-deployment.yml/runs*) [[ -f "$ROOT/later-fail" ]] && return 1; cat "$ROOT/later.json" ;;',
      '*actions/runs\\?head_sha*) [[ -f "$ROOT/gh-fail" ]] && return 1; k=${${3##*head_sha=}%%&*}; f="$ROOT/allruns-$k.json"; [[ -f "$f" ]] || f="$ROOT/allruns.json"; cat "$f" ;;',
      '*/jobs\\?*) k=${${3#*actions/runs/}%%/*}; f="$ROOT/jobs-$k.json"; [[ -f "$f" ]] || f="$ROOT/jobs.json"; cat "$f" ;;',
      '*) k=${${3#*check-runs/}%%/*}; f="$ROOT/annotations-$k.json"; [[ -f "$f" ]] || f="$ROOT/annotations.json"; cat "$f" ;; esac; }',
      // The merge commit is an ancestor of the heads listed in contains; a head listed in unknown
      // isn't fetched (128)
      'git() { print -r -- "$*" >> "$ROOT/git-calls"; [[ -f "$ROOT/unknown" ]] && grep -qxF -- "$6" "$ROOT/unknown" && return 128; grep -qxF -- "$6" "$ROOT/contains"; }',
      source,
      `read_deploy '${JSON.stringify(entry)}' COD-5`
    ].join('\n');
    return spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
  };
  const newest = {
    id: 99,
    created_at: '2026-01-03T00:00:00Z',
    status: 'completed',
    conclusion: 'success',
    html_url: 'https://github.com/codeware-sthlm/cdwr/actions/runs/99'
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'read-deploy-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('asks for the runs of the merge commit of every event in one list', () => {
    expect(source).toContain('actions/runs?head_sha=$sha&per_page=100');
    expect(source).not.toContain('event=push&per_page');
    expect(cutFn('deploy_of')).not.toContain(
      'workflows/fly-deployment.yml/runs'
    );
    expect(cutFn('read_deploy')).not.toContain(
      'workflows/fly-deployment.yml/runs'
    );
    expect(cutFn('later_deploy')).toContain(
      'workflows/fly-deployment.yml/runs?branch=main&event=push&status=success&created=%3E%3D$merged&per_page=100'
    );
  });

  it('reads success from a clean deploy of the newest run', () => {
    const r = run(merged, [
      {
        ...newest,
        id: 98,
        created_at: '2026-01-01T00:00:00Z',
        conclusion: 'failure'
      },
      newest
    ]);
    const deploy = JSON.parse(r.stdout);
    expect(deploy).toMatchObject({ state: 'success', run: newest.html_url });
    expect(deploy.at).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(read('calls').split('\n').filter(Boolean)).toEqual([
      'repos/codeware-sthlm/cdwr/actions/runs?head_sha=cafe123&per_page=100',
      'repos/codeware-sthlm/cdwr/actions/runs/99/jobs?per_page=100',
      'repos/codeware-sthlm/cdwr/check-runs/11/annotations',
      'repos/codeware-sthlm/cdwr/check-runs/12/annotations'
    ]);
    expect(read('watch-notes.jsonl')).toBe('');
  });

  it('reads skipped from the deploy guard’s warning', () => {
    const r = run(
      merged,
      [newest],
      [
        {
          annotation_level: 'warning',
          message: 'The commit is older than the deployed one'
        }
      ]
    );
    expect(JSON.parse(r.stdout).state).toBe('skipped');
  });

  it('reads a cancelled run’s annotations, so a timeout is failure', () => {
    const r = run(
      merged,
      [{ ...newest, conclusion: 'cancelled' }],
      [
        {
          annotation_level: 'failure',
          message:
            'The job running on runner GitHub Actions 2 has exceeded the maximum execution time of 30 minutes.'
        }
      ]
    );
    expect(JSON.parse(r.stdout).state).toBe('failure');
    expect(read('calls').split('\n').filter(Boolean)).toHaveLength(4);
  });

  it('reads a cancelled run without a timeout as superseded', () => {
    const r = run(merged, [{ ...newest, conclusion: 'cancelled' }]);
    expect(JSON.parse(r.stdout).state).toBe('superseded');
  });

  it('reads failure without reading the jobs', () => {
    const r = run(merged, [{ ...newest, conclusion: 'failure' }]);
    expect(JSON.parse(r.stdout).state).toBe('failure');
    expect(read('calls').split('\n').filter(Boolean)).toHaveLength(1);
  });

  const build = (name: string, conclusion: string | null, over = {}) => ({
    name,
    path: `.github/workflows/${name.toLowerCase().replace(/ /g, '-')}.yml`,
    html_url: `https://github.com/codeware-sthlm/cdwr/actions/runs/${name.toLowerCase().replace(/ /g, '-')}`,
    status: conclusion === null ? 'in_progress' : 'completed',
    conclusion,
    event: 'push',
    created_at: '2026-01-03T00:00:00Z',
    ...over
  });

  const ref = (name: string) => ({
    name,
    url: `https://github.com/codeware-sthlm/cdwr/actions/runs/${name.toLowerCase().replace(/ /g, '-')}`
  });

  it('prints no failed or pending workflows for a clean deploy', () => {
    const r = run(merged, [newest], [], [build('Desk image', 'success')]);
    expect(JSON.parse(r.stdout)).toMatchObject({
      state: 'success',
      run: newest.html_url,
      failed: [],
      pending: []
    });
  });

  it('reads failure naming a failed image build, with its run, over a successful deploy', () => {
    const r = run(
      merged,
      [newest],
      [],
      [build('Desk image', 'failure'), build('ci', 'failure')]
    );
    expect(JSON.parse(r.stdout)).toMatchObject({
      state: 'failure',
      run: ref('Desk image').url,
      failed: [ref('Desk image')]
    });
  });

  it('names a failed deploy first, with its own run', () => {
    const r = run(
      merged,
      [{ ...newest, conclusion: 'failure' }],
      [],
      [build('Desk image', 'failure')]
    );
    expect(JSON.parse(r.stdout)).toMatchObject({
      state: 'failure',
      run: newest.html_url,
      failed: [
        { name: 'Fly Deployment', url: newest.html_url },
        ref('Desk image')
      ]
    });
  });

  it('ignores workflows that are not image builds', () => {
    const r = run(
      merged,
      [newest],
      [],
      [build('ci', 'failure'), build('e2e', null)]
    );
    expect(JSON.parse(r.stdout)).toMatchObject({
      state: 'success',
      failed: [],
      pending: []
    });
  });

  it('stays pending while an image build runs, naming it', () => {
    const r = run(merged, [newest], [], [build('Desk image', null)]);
    expect(JSON.parse(r.stdout)).toMatchObject({
      state: 'pending',
      failed: [],
      pending: [ref('Desk image')]
    });
  });

  it('reads unknown naming the pending image build 3 hours after the merge', () => {
    const r = run(
      {
        ...merged,
        mergedAt: new Date(Date.now() - 4 * 3_600_000).toISOString()
      },
      [newest],
      [],
      [build('Desk image', null)]
    );
    expect(JSON.parse(r.stdout)).toMatchObject({
      state: 'unknown',
      pending: [ref('Desk image')]
    });
  });

  it('reads pending while the run is going or missing', () => {
    expect(
      JSON.parse(
        run(merged, [{ ...newest, status: 'in_progress', conclusion: null }])
          .stdout
      ).state
    ).toBe('pending');
    expect(JSON.parse(run(merged, []).stdout)).toMatchObject({
      state: 'pending',
      run: null
    });
  });

  it('prints nothing and warns once an hour when a read fails', () => {
    writeFileSync(join(root, 'gh-fail'), '');
    const r = run(merged, [newest]);
    expect(r.stdout).toBe('');
    expect(read('records')).toBe(
      'warn COD-5 watch: could not read the deploy\n'
    );
    // The next tick notes it again, but the warn row waits an hour
    run(merged, [newest]);
    expect(read('notes').split('\n').filter(Boolean)).toHaveLength(2);
    expect(read('records')).toBe(
      'warn COD-5 watch: could not read the deploy\n'
    );
  });

  it.each([
    ['not merged on its own', { ...merged, autoMerge: undefined }],
    ['not merged', { ...merged, state: 'open' }],
    ['no merge commit', { ...merged, mergeCommit: null }],
    ['already settled', { ...merged, deploy: { state: 'success' } }]
  ])('reads nothing for an entry %s', (_name, entry) => {
    const r = run(entry, [newest]);
    expect(r.stdout).toBe('');
    expect(read('calls')).toBe('');
  });

  it.each(['workflow_dispatch', 'schedule'])(
    'does not count a %s Fly Deployment run as the deploy',
    (event) => {
      const r = run(merged, [{ ...newest, event }]);
      expect(JSON.parse(r.stdout)).toMatchObject({
        state: 'pending',
        run: null
      });
    }
  );

  it('does not count an image build run started by workflow_dispatch', () => {
    const r = run(
      merged,
      [newest],
      [],
      [build('Desk image', 'failure', { event: 'workflow_dispatch' })]
    );
    expect(JSON.parse(r.stdout)).toMatchObject({
      state: 'success',
      failed: [],
      pending: []
    });
  });

  describe('a run list past the 128 KiB of one argument', () => {
    // 98 other push runs, each carrying a commit message as a real run does
    const padding = Array.from({ length: 98 }, (_, i) =>
      build(`ci ${i}`, 'success', {
        head_commit: { message: 'x'.repeat(2048) }
      })
    );

    it('still reads the deploy, with no warn', () => {
      const r = run(
        merged,
        [newest],
        [],
        [build('Desk image', 'success'), ...padding]
      );
      expect(read('allruns.json').length).toBeGreaterThan(128 * 1024);
      expect(JSON.parse(r.stdout)).toMatchObject({
        state: 'success',
        run: newest.html_url,
        failed: [],
        pending: []
      });
      expect(read('notes')).toBe('');
      expect(read('records')).toBe('');
    });

    it('names a failed image build and its run', () => {
      const r = run(
        merged,
        [newest],
        [],
        [build('Desk image', 'failure'), ...padding]
      );
      expect(JSON.parse(r.stdout)).toMatchObject({
        state: 'failure',
        run: ref('Desk image').url,
        failed: [ref('Desk image')]
      });
    });
  });

  describe('a settled deploy read again', () => {
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
    const failed = (over: Record<string, unknown> = {}) => ({
      ...merged,
      deploy: {
        state: 'failure',
        run: 'https://github.com/codeware-sthlm/cdwr/actions/runs/50',
        at: ago(3_600_000),
        ...over
      }
    });

    it('prints success with recovered and checkedAt once a re-run went green', () => {
      const r = run(failed(), [newest]);
      const deploy = JSON.parse(r.stdout);
      expect(deploy).toMatchObject({
        state: 'success',
        run: newest.html_url,
        recovered: 'failure'
      });
      expect(deploy.at).toMatch(/^\d{4}-\d\d-\d\dT/);
      expect(deploy.checkedAt).toBe(deploy.at);
    });

    it('prints the new settled read with checkedAt when it still fails', () => {
      const r = run(failed(), [{ ...newest, conclusion: 'failure' }]);
      const deploy = JSON.parse(r.stdout);
      expect(deploy).toMatchObject({ state: 'failure', run: newest.html_url });
      expect(deploy.checkedAt).toBe(deploy.at);
      expect(deploy).not.toHaveProperty('recovered');
    });

    it('prints the old deploy with checkedAt only while a re-run still goes', () => {
      const entry = failed();
      const r = run(entry, [
        { ...newest, status: 'in_progress', conclusion: null }
      ]);
      const deploy = JSON.parse(r.stdout);
      expect(deploy).toMatchObject({
        state: 'failure',
        run: entry.deploy.run,
        at: entry.deploy.at
      });
      expect(deploy.checkedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
      expect(deploy).not.toHaveProperty('recovered');
    });

    it('reads again ten minutes after the last read, counted from checkedAt', () => {
      const r = run(failed({ checkedAt: ago(601_000) }), [newest]);
      expect(JSON.parse(r.stdout)).toMatchObject({ recovered: 'failure' });
    });

    describe('with a later deploy on main', () => {
      const later = (head: string, created: string, id: number) => ({
        id,
        head_sha: head,
        created_at: created
      });
      const deployRun = (id: number, over: Record<string, unknown> = {}) => ({
        workflow_runs: [
          {
            event: 'push',
            name: 'Fly Deployment',
            path: '.github/workflows/fly-deployment.yml',
            id,
            created_at: '2026-01-04T00:00:00Z',
            status: 'completed',
            conclusion: 'success',
            html_url: `https://github.com/codeware-sthlm/cdwr/actions/runs/${id}`,
            ...over
          }
        ]
      });
      const url = (id: number) =>
        `https://github.com/codeware-sthlm/cdwr/actions/runs/${id}`;
      const own = { ...newest, conclusion: 'failure' };

      it('keeps the hold when the merge commit has a successful deploy run of its own', () => {
        // Its deploy succeeded and an image build failed: a later deploy redeploys none of its apps
        const r = run(failed(), [own], [], [], {
          later: [
            later('cafe123', '2026-01-03T00:00:00Z', 99),
            later('beef456', '2026-01-04T00:00:00Z', 201)
          ],
          contains: ['beef456'],
          files: { 'allruns-beef456.json': deployRun(201) }
        });
        const deploy = JSON.parse(r.stdout);
        expect(deploy).toMatchObject({ state: 'failure' });
        expect(deploy).not.toHaveProperty('via');
        expect(read('calls')).not.toContain('head_sha=beef456');
      });

      it('judges the later run by its deploy, not its own image builds', () => {
        const r = run(failed(), [own], [], [], {
          later: [later('beef456', '2026-01-04T00:00:00Z', 201)],
          contains: ['beef456'],
          files: {
            'allruns-beef456.json': {
              workflow_runs: [
                ...deployRun(201).workflow_runs,
                {
                  event: 'push',
                  name: 'Agent host image',
                  path: '.github/workflows/agent-host-image.yml',
                  id: 301,
                  status: 'completed',
                  conclusion: 'failure',
                  created_at: '2026-01-04T00:00:00Z',
                  html_url: url(301)
                }
              ]
            }
          }
        });
        expect(JSON.parse(r.stdout)).toMatchObject({
          state: 'success',
          via: { sha: 'beef456', run: url(201) }
        });
      });

      it('keeps the hold when more than one page of runs came since the merge', () => {
        put('later.json', {
          total_count: 101,
          workflow_runs: [later('beef456', '2026-01-04T00:00:00Z', 201)]
        });
        const r = run(failed(), [own], [], [], {
          contains: ['beef456'],
          files: { 'allruns-beef456.json': deployRun(201) }
        });
        expect(JSON.parse(r.stdout)).not.toHaveProperty('via');
        expect(read('notes')).toContain(
          'warn: watch: more than 100 deploys since cafe123 (COD-5), the earliest is not read'
        );
      });

      it('recovers from the earliest later run that contains the merge commit, with via', () => {
        const entry = failed();
        const r = run(entry, [own], [], [], {
          later: [
            later('aaa0000', '2026-01-03T00:00:00Z', 99),
            later('beef456', '2026-01-04T00:00:00Z', 201)
          ],
          contains: ['beef456'],
          files: { 'allruns-beef456.json': deployRun(201) }
        });
        const deploy = JSON.parse(r.stdout);
        expect(deploy).toEqual({
          state: 'success',
          run: url(201),
          failed: [],
          pending: [],
          at: deploy.at,
          checkedAt: deploy.at,
          recovered: 'failure',
          via: { sha: 'beef456', run: url(201) }
        });
        expect(read('calls')).toContain(
          `fly-deployment.yml/runs?branch=main&event=push&status=success&created=%3E%3D${merged.mergedAt}&per_page=100`
        );
        // The merge commit itself is not asked whether it contains itself
        expect(read('git-calls')).not.toContain('cafe123 cafe123');
      });

      it('keeps the hold when the earliest containing run was skipped, even if a later one is green', () => {
        const r = run(failed(), [own], [], [], {
          later: [
            later('beef456', '2026-01-04T00:00:00Z', 201),
            later('f00d789', '2026-01-05T00:00:00Z', 202)
          ],
          contains: ['beef456', 'f00d789'],
          files: {
            'allruns-beef456.json': deployRun(201),
            'jobs-201.json': { jobs: [{ id: 2011 }] },
            'annotations-2011.json': [
              {
                annotation_level: 'warning',
                message: 'The commit is older than the deployed one'
              }
            ],
            'allruns-f00d789.json': deployRun(202, {
              created_at: '2026-01-05T00:00:00Z'
            })
          }
        });
        const deploy = JSON.parse(r.stdout);
        expect(deploy).toMatchObject({ state: 'failure', run: url(99) });
        expect(deploy).not.toHaveProperty('via');
        expect(deploy).not.toHaveProperty('recovered');
        expect(read('calls')).not.toContain('head_sha=f00d789');
      });

      it('passes over a run whose head does not contain the merge commit', () => {
        const r = run(failed(), [own], [], [], {
          later: [
            later('aaa1111', '2026-01-03T12:00:00Z', 200),
            later('beef456', '2026-01-04T00:00:00Z', 201)
          ],
          contains: ['beef456'],
          files: {
            'allruns-aaa1111.json': deployRun(200),
            'allruns-beef456.json': deployRun(201)
          }
        });
        expect(JSON.parse(r.stdout)).toMatchObject({
          state: 'success',
          via: { sha: 'beef456' }
        });
        expect(read('git-calls')).toContain('aaa1111');
        expect(read('calls')).not.toContain('head_sha=aaa1111');
      });

      it('keeps the hold when a run head is not fetched, rather than trust a newer run', () => {
        const r = run(failed(), [own], [], [], {
          later: [
            later('aaa1111', '2026-01-03T12:00:00Z', 200),
            later('beef456', '2026-01-04T00:00:00Z', 201)
          ],
          contains: ['beef456'],
          unknown: ['aaa1111'],
          files: { 'allruns-beef456.json': deployRun(201) }
        });
        const deploy = JSON.parse(r.stdout);
        expect(deploy).toMatchObject({ state: 'failure' });
        expect(deploy).not.toHaveProperty('via');
        expect(read('notes')).toContain(
          'warn: watch: could not tell whether aaa1111 contains cafe123 (COD-5)'
        );
        expect(read('calls')).not.toContain('head_sha=beef456');
      });

      it('keeps the hold when no listed run contains the merge commit', () => {
        const r = run(failed(), [own], [], [], {
          later: [later('aaa1111', '2026-01-04T00:00:00Z', 200)]
        });
        const deploy = JSON.parse(r.stdout);
        expect(deploy).toMatchObject({ state: 'failure' });
        expect(deploy).not.toHaveProperty('via');
      });

      it('keeps the hold and notes a warn when the list cannot be read', () => {
        const r = run(failed(), [own], [], [], { later: 'fail' });
        const deploy = JSON.parse(r.stdout);
        expect(deploy).toMatchObject({ state: 'failure' });
        expect(deploy).not.toHaveProperty('via');
        expect(read('notes')).toContain(
          'warn: watch: could not read the later deploys of cafe123 (COD-5)'
        );
      });

      it('never lists later runs when the merge commit itself reads success', () => {
        run(failed(), [newest], [], [], { later: [] });
        expect(read('calls')).not.toContain('fly-deployment.yml/runs');
      });

      it('never lists later runs on a first read', () => {
        const r = run(merged, [own], [], [], { later: [] });
        expect(JSON.parse(r.stdout)).toMatchObject({ state: 'failure' });
        expect(read('calls')).not.toContain('fly-deployment.yml/runs');
      });
    });

    it.each([
      ['read under ten minutes ago', failed({ at: ago(300_000) })],
      ['checked under ten minutes ago', failed({ checkedAt: ago(300_000) })],
      [
        'merged over seven days ago',
        {
          ...failed(),
          mergedAt: new Date(Date.now() - 8 * 86_400_000).toISOString()
        }
      ]
    ])('prints nothing and calls gh for a failure %s', (_name, entry) => {
      const r = run(entry, [newest]);
      expect(r.stdout).toBe('');
      expect(read('calls')).toBe('');
    });
  });
});

describe('run.sh deploy_health', () => {
  const cutFn = (name: string) =>
    SCRIPT.slice(
      SCRIPT.indexOf(`${name}() {`),
      SCRIPT.indexOf('\n}\n', SCRIPT.indexOf(`${name}() {`)) + 3
    );
  const source = cutFn('deploy_health');
  requireTools('zsh', 'jq');
  let root: string;
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';

  // A cdwr.mjs that writes what it got to child.json, then acts as `body` says
  const cdwr = (body: string) => {
    mkdirSync(join(root, 'repo/tools/cdwr/bin'), { recursive: true });
    writeFileSync(
      join(root, 'repo/tools/cdwr/bin/cdwr.mjs'),
      [
        `import { writeFileSync } from 'node:fs';`,
        `const e = process.env;`,
        `const argv = process.argv.slice(2);`,
        `writeFileSync(${JSON.stringify(join(root, 'child.json'))}, JSON.stringify({ argv,`,
        `  env: { fly: !!e.FLY_API_TOKEN, sentry: !!e.PLATFORM_SENTRY_AUTH_TOKEN, org: !!e.PLATFORM_SENTRY_ORG } }));`,
        `const check = argv[argv.indexOf('--check') + 1];`,
        body
      ].join('\n')
    );
  };
  const OK = `console.log(JSON.stringify({ ok: true, result: { check, state: 'ok', failed: [] } }));`;

  const run = (kind: string, seen = '', deadline = 3) => {
    const script = [
      `ROOT="${root}"; HOME_DIR="${root}"; REPO="${root}/repo"`,
      `AGENT_QUEUE_HEALTH_DEADLINE=${deadline}`,
      // The credentials are shell variables, never exported
      'FLY_API_TOKEN=fly-x; typeset +x FLY_API_TOKEN',
      'PLATFORM_SENTRY_AUTH_TOKEN=sentry-x; typeset +x PLATFORM_SENTRY_AUTH_TOKEN',
      'PLATFORM_SENTRY_ORG=org-x; typeset +x PLATFORM_SENTRY_ORG',
      source,
      // The real call form: a command substitution waits for every writer of its pipe
      `out="$(deploy_health cafe123 ${kind} '${seen}')"`,
      'print -r -- "$out"'
    ].join('\n');
    const start = Date.now();
    const res = spawnSync('zsh', ['-c', script], {
      encoding: 'utf8',
      timeout: 30_000
    });
    return { res, seconds: (Date.now() - start) / 1000 };
  };
  const child = () => JSON.parse(read('child.json'));

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'deploy-health-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('prints the result object of the check', () => {
    cdwr(OK);
    const { res } = run('health');
    expect(JSON.parse(res.stdout)).toEqual({
      check: 'health',
      state: 'ok',
      failed: []
    });
  });

  it('runs cdwr agent deploy-health for the commit with the check and no seen keys', () => {
    cdwr(OK);
    run('health');
    expect(child().argv).toEqual([
      'agent',
      'deploy-health',
      'cafe123',
      '--check',
      'health',
      '--yes',
      '--json'
    ]);
  });

  it('hands the seen keys of the Sentry check over as --seen', () => {
    cdwr(OK);
    const { res } = run('sentry', 'CMS-1,CMS-2');
    expect(JSON.parse(res.stdout)).toMatchObject({ check: 'sentry' });
    expect(child().argv).toEqual([
      'agent',
      'deploy-health',
      'cafe123',
      '--check',
      'sentry',
      '--seen',
      'CMS-1,CMS-2',
      '--yes',
      '--json'
    ]);
  });

  it('gives the platform credentials to the command, from unexported shell variables', () => {
    cdwr(OK);
    run('health');
    expect(child().env).toEqual({ fly: true, sentry: true, org: true });
  });

  it('prints unread for a result of another check', () => {
    cdwr(
      `console.log(JSON.stringify({ ok: true, result: { check: 'sentry', state: 'ok' } }));`
    );
    const { res } = run('health');
    expect(JSON.parse(res.stdout)).toEqual({
      check: 'health',
      state: 'unread',
      reason: 'cdwr agent deploy-health failed (0)'
    });
  });

  it.each([
    ['prints ok: false', `console.log('{"ok":false}'); process.exit(1);`],
    ['exits 1 with no output', 'process.exit(1);']
  ])('prints unread when the command %s', (_name, body) => {
    cdwr(body);
    const { res } = run('health');
    expect(JSON.parse(res.stdout)).toEqual({
      check: 'health',
      state: 'unread',
      reason: 'cdwr agent deploy-health failed (1)'
    });
  });

  it('stops the command at its deadline and prints unread', () => {
    cdwr('setTimeout(() => undefined, 5000);');
    const { res, seconds } = run('health', '', 1);
    expect(JSON.parse(res.stdout)).toEqual({
      check: 'health',
      state: 'unread',
      reason: 'timed out after 1s'
    });
    expect(seconds).toBeLessThan(3);
  });

  // The deadline's watchdog must not hold the command substitution's pipe open
  it('returns when the command is done, not at its deadline', () => {
    cdwr(OK);
    const { seconds } = run('health', '', 10);
    expect(seconds).toBeLessThan(5);
  }, 30_000);
});

describe('run.sh deploy_followup', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  const cutFn = (name: string) =>
    SCRIPT.slice(
      SCRIPT.indexOf(`${name}() {`),
      SCRIPT.indexOf('\n}\n', SCRIPT.indexOf(`${name}() {`)) + 3
    );
  const source = cutFn('deploy_followup');
  requireTools('zsh', 'jq');
  let root: string;
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  const lines = (name: string) => read(name).split('\n').filter(Boolean);
  const put = (name: string, value: unknown) =>
    writeFileSync(join(root, name), JSON.stringify(value));
  const ago = (ms: number) =>
    new Date(Date.now() - ms).toISOString().replace(/\.\d+Z$/, 'Z');

  const settled = (deploy: Record<string, unknown> = {}) => ({
    pr: 754,
    state: 'merged',
    mergeCommit: 'cafe123',
    mergedAt: ago(600_000),
    autoMerge: { tries: 1 },
    deploy: { state: 'success', at: ago(300_000), ...deploy }
  });
  const read1 = (state: string, over: Record<string, unknown> = {}) =>
    put('health-health.json', { check: 'health', state, failed: [], ...over });
  const sentryOut = (over: Record<string, unknown> = {}) =>
    put('health-sentry.json', {
      check: 'sentry',
      state: 'ok',
      releases: ['cafe123'],
      new: [],
      ...over
    });
  const REVERT = {
    sha: 'cafe123',
    pr: 901,
    branch: 'revert-cod-5-cafe123',
    oid: 'r1',
    files: ['a.txt'],
    at: '2026-10-01T00:00:00Z',
    outcome: 'opened'
  };

  // Runs deploy_followup on an entry with deploy_health and open_revert answering from the files
  // health-<kind>.json and revert.json; every call is logged. Prints the entry.
  const run = (entry: unknown) => {
    // Unless the test wrote its own, Sentry reads as failed, so only the health check shows
    if (!existsSync(join(root, 'health-sentry.json'))) {
      put('health-sentry.json', {
        check: 'sentry',
        state: 'unread',
        reason: 'no read'
      });
    }
    put('entry.json', entry);
    const script = [
      `ROOT="${root}"; HOME_DIR="${root}"`,
      `note() { print -r -- "$*" >> "$ROOT/notes"; }`,
      `record() { print -r -- "$*" >> "$ROOT/records"; }`,
      `notice() { print -r -- "$*" >> "$ROOT/notices"; }`,
      `watch() { jq -L "${DIR}" "$@"; }`,
      'watch_err() { :; }',
      'area_note() { print -r -- "$3 $4 $5" >> "$ROOT/area-notes"; }',
      source,
      // The health read: one line per call, its answer from a file
      'deploy_health() { print -r -- "$*" >> "$ROOT/health-calls"; cat "$ROOT/health-$2.json"; }',
      // The revert: one line per call, its record from a file
      'open_revert() { print -r -- "$1" >> "$ROOT/revert-calls"; cat "$ROOT/revert.json"; }',
      'deploy_followup "$(cat "$ROOT/entry.json")" COD-5'
    ].join('\n');
    const res = spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
    return {
      res,
      entry: res.stdout.trim() ? JSON.parse(res.stdout) : null
    };
  };
  const healthCalls = () =>
    lines('health-calls').filter((l) => l.startsWith('cafe123 health'));
  const sentryCalls = () =>
    lines('health-calls').filter((l) => l.startsWith('cafe123 sentry'));

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'deploy-followup-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('makes no health or Sentry read for a hold a later deploy recovered', () => {
    read1('failed', { failed: ['cdwr-cms'] });
    const entry = settled({
      recovered: 'failure',
      via: { sha: 'beef456', run: 'https://x/201' }
    });
    const { entry: out } = run(entry);
    expect(out).toEqual(entry);
    expect(read('health-calls')).toBe('');
    expect(read('revert-calls')).toBe('');
  });

  describe('the health check', () => {
    it('reads it once for a settled deploy and stores it with its time', () => {
      read1('ok');
      const { entry } = run(settled());
      expect(healthCalls()).toEqual(['cafe123 health']);
      expect(entry.deploy.health).toEqual({
        state: 'ok',
        failed: [],
        reason: null,
        at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
        tries: 1
      });
      expect(entry.deploy.state).toBe('success');
    });

    it('opens nothing and tells nothing when the apps are healthy', () => {
      read1('ok');
      const { entry } = run(settled());
      expect(read('revert-calls')).toBe('');
      expect(read('notices')).toBe('');
      expect(entry).not.toHaveProperty('revert');
    });

    it('does not read it again for an entry that has one', () => {
      const health = { state: 'ok', failed: [], reason: null, at: ago(60_000) };
      const { entry } = run(settled({ health }));
      expect(healthCalls()).toEqual([]);
      expect(entry.deploy.health).toEqual(health);
    });

    it('opens the revert once for a failed check, stores it and tells Håkan with one action notice', () => {
      read1('failed', { failed: ['cms', 'headless'] });
      put('revert.json', REVERT);
      const { entry } = run(settled({ state: 'failure' }));
      expect(lines('revert-calls')).toEqual(['COD-5']);
      expect(entry.revert).toEqual(REVERT);
      expect(entry.deploy.health.state).toBe('failed');
      const notices = lines('notices');
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatch(/^action watch COD-5: /);
      expect(notices[0]).toContain('cms, headless');
      expect(notices[0]).toContain('revert PR 901');
    });

    it('notes the health failure and the revert as area events', () => {
      read1('failed', { failed: ['cms'] });
      put('revert.json', REVERT);
      run(settled());
      expect(lines('area-notes')).toEqual([
        'health-failed health-failed:COD-5:754 {"sha":"cafe123"}',
        'revert revert:COD-5:754:901 {"revert":901}'
      ]);
    });

    it('tells why no revert PR was opened', () => {
      read1('failed', { failed: ['cms'] });
      put('revert.json', { ...REVERT, pr: null, outcome: 'no GitHub app' });
      const { entry } = run(settled());
      const notices = lines('notices');
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatch(/^action watch COD-5: /);
      expect(notices[0]).toContain('no revert PR: no GitHub app');
      expect(entry.revert).toMatchObject({
        pr: null,
        outcome: 'no GitHub app'
      });
    });

    it('opens no second revert for an entry that has one', () => {
      read1('failed', { failed: ['cms'] });
      put('revert.json', REVERT);
      const first = run(settled()).entry;
      const second = run(first).entry;
      expect(lines('revert-calls')).toHaveLength(1);
      expect(healthCalls()).toHaveLength(1);
      expect(second.revert).toEqual(REVERT);
    });

    it('warns once for an unread check and never reverts', () => {
      read1('unread', { reason: 'timed out after 180s' });
      const { entry } = run(settled());
      expect(lines('records')).toEqual([
        'warn COD-5 watch: deploy health not read: timed out after 180s'
      ]);
      expect(read('revert-calls')).toBe('');
      expect(read('notices')).toBe('');
      expect(entry.deploy.health.state).toBe('unread');
      expect(entry).not.toHaveProperty('revert');
    });

    it('stores an unread check for a result that is no object', () => {
      put('health-health.json', 'oops');
      const { entry } = run(settled());
      expect(entry.deploy.health.state).toBe('unread');
      expect(read('revert-calls')).toBe('');
    });

    it.each(['pending', 'unknown', 'skipped'])(
      'reads nothing for a %s deploy',
      (state) => {
        run(settled({ state }));
        expect(healthCalls()).toEqual([]);
        expect(sentryCalls()).toEqual([]);
      }
    );
  });

  describe('the Sentry issues of the release', () => {
    const healthy = (sentry?: unknown, healthAgo = 60_000) =>
      settled({
        health: { state: 'ok', failed: [], reason: null, at: ago(healthAgo) },
        ...(sentry === undefined ? {} : { sentry })
      });

    it('hands the seen keys over comma-joined and reads nothing after the hour', () => {
      sentryOut();
      run(healthy({ seen: ['CMS-1', 'CMS-2'], at: ago(1000) }));
      expect(sentryCalls()).toEqual(['cafe123 sentry CMS-1,CMS-2']);
      rmSync(join(root, 'health-calls'));
      run(healthy({ seen: ['CMS-1'], at: ago(1000) }, 3_700_000));
      expect(sentryCalls()).toEqual([]);
    });

    it('tells each new issue with its key and url, never its title', () => {
      sentryOut({
        new: [
          { key: 'CMS-3', url: 'https://sentry.io/i/3', title: 'Secret title' },
          { key: 'CMS-4', url: 'https://sentry.io/i/4', title: 'Other title' }
        ]
      });
      run(healthy());
      const notices = lines('notices');
      expect(notices).toHaveLength(2);
      expect(notices[0]).toMatch(/^action watch COD-5: /);
      expect(notices[0]).toContain('CMS-3');
      expect(notices[0]).toContain('https://sentry.io/i/3');
      expect(notices[1]).toContain('CMS-4');
      expect(read('notices')).not.toContain('title');
      expect(read('notes')).not.toContain('title');
      expect(read('records')).not.toContain('title');
    });

    it('keeps the seen keys merged and unique, with the releases and the time', () => {
      sentryOut({
        new: [{ key: 'CMS-3', url: 'https://sentry.io/i/3', title: 't' }]
      });
      const { entry } = run(
        healthy({ seen: ['CMS-2', 'CMS-1'], releases: ['old'], at: ago(1000) })
      );
      expect(entry.deploy.sentry).toEqual({
        seen: ['CMS-1', 'CMS-2', 'CMS-3'],
        releases: ['cafe123'],
        at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/)
      });
    });

    it('reads for the first time with no seen keys, and tells nothing when nothing is new', () => {
      sentryOut();
      const { entry } = run(healthy());
      expect(sentryCalls()).toEqual(['cafe123 sentry ']);
      expect(read('notices')).toBe('');
      expect(entry.deploy.sentry.seen).toEqual([]);
    });

    it('stores "not configured" as the string and reads no more', () => {
      sentryOut({ state: 'not configured', releases: undefined });
      const first = run(healthy()).entry;
      expect(first.deploy.sentry).toBe('not configured');
      expect(sentryCalls()).toHaveLength(1);
      const second = run(first).entry;
      expect(sentryCalls()).toHaveLength(1);
      expect(second.deploy.sentry).toBe('not configured');
    });

    it('leaves deploy.sentry as it was when the read failed', () => {
      put('health-sentry.json', {
        check: 'sentry',
        state: 'unread',
        reason: 'timed out after 180s'
      });
      const sentry = { seen: ['CMS-1'], releases: ['cafe123'], at: ago(1000) };
      expect(run(healthy(sentry)).entry.deploy.sentry).toEqual(sentry);
      expect(read('notes')).toContain('Sentry issues not read: timed out');
      expect(run(healthy()).entry.deploy).not.toHaveProperty('sentry');
    });

    it('reads in the same run as the health check, right after it', () => {
      read1('ok');
      sentryOut();
      run(settled());
      expect(lines('health-calls')).toEqual([
        'cafe123 health',
        'cafe123 sentry '
      ]);
    });
  });
});

describe('run.sh revert_tick', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  const cutFn = (name: string) =>
    SCRIPT.slice(
      SCRIPT.indexOf(`${name}() {`),
      SCRIPT.indexOf('\n}\n', SCRIPT.indexOf(`${name}() {`)) + 3
    );
  const source = cutFn('revert_tick');
  requireTools('zsh', 'jq');
  let root: string;
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  const lines = (name: string) => read(name).split('\n').filter(Boolean);
  const put = (name: string, value: unknown) =>
    writeFileSync(join(root, name), JSON.stringify(value));

  const HOLDS = [{ glob: 'tools/cdwr/agent-queue/**', reason: 'kernel' }];
  const REVERT = {
    sha: 'cafe123',
    pr: 901,
    branch: 'revert-cod-5-cafe123',
    oid: 'r1',
    files: ['a.txt', 'b.txt'],
    at: '2026-10-01T00:00:00Z',
    outcome: 'opened'
  };
  const entryOf = (revert: Record<string, unknown> | null = REVERT) => ({
    pr: 754,
    state: 'merged',
    mergeCommit: 'cafe123',
    autoMerge: { tries: 1 },
    deploy: { state: 'failure' },
    ...(revert === null ? {} : { revert })
  });
  const node = (over: Record<string, unknown> = {}) => ({
    id: 'PR_rev1',
    state: 'OPEN',
    isDraft: false,
    mergeable: 'MERGEABLE',
    mergeQueueEntry: null,
    headRefName: 'revert-cod-5-cafe123',
    headRefOid: 'r1',
    commits: {
      totalCount: 1,
      nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }]
    },
    reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [] },
    files: {
      pageInfo: { hasNextPage: false },
      nodes: [{ path: 'a.txt' }, { path: 'b.txt' }]
    },
    ...over
  });

  const run = (entry: unknown, answer: unknown = node()) => {
    put('entry.json', entry);
    put('node.json', answer);
    const script = [
      `ROOT="${root}"; HOME_DIR="${root}"; PR_QUERY=q`,
      `note() { print -r -- "$*" >> "$ROOT/notes"; }`,
      `notice() { print -r -- "$*" >> "$ROOT/notices"; }`,
      `watch() { jq -L "${DIR}" "$@"; }`,
      'watch_err() { :; }',
      // The read of the revert PR: logged, answered from node.json
      'gh_read() { print -r -- "$*" >> "$ROOT/gh-calls"; cat "$ROOT/node.json"; }',
      // The merge: one line per call; it fails with a reason while act-fail exists
      'desk_pr_act() { print -r -- "$*" >> "$ROOT/act"; [[ -f "$ROOT/act-fail" ]] || return 0; print -r -- "GitHub said no"; return 1; }',
      source,
      `revert_tick "$(cat "$ROOT/entry.json")" COD-5 '${JSON.stringify(HOLDS)}' '[]' '{"holds":[],"areas":[]}'`
    ].join('\n');
    const res = spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
    return { res, entry: JSON.parse(res.stdout) };
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'revert-tick-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it.each([
    ['has no revert', entryOf(null)],
    ['has a revert with no PR', entryOf({ ...REVERT, pr: null })],
    [
      'has a revert that was enqueued',
      entryOf({ ...REVERT, autoMerge: { ok: true } })
    ],
    ['has a revert that merged', entryOf({ ...REVERT, state: 'merged' })],
    ['has a revert that closed', entryOf({ ...REVERT, state: 'closed' })]
  ])('leaves an entry that %s as it is, with no read', (_name, input) => {
    const { entry } = run(input);
    expect(entry).toEqual(input);
    expect(read('gh-calls')).toBe('');
    expect(read('act')).toBe('');
  });

  it('reads the revert PR by its number', () => {
    run(entryOf());
    expect(lines('gh-calls')).toHaveLength(1);
    expect(lines('gh-calls')[0]).toContain('-F n=901');
  });

  it('leaves the entry as it was when the PR is not read', () => {
    const { entry } = run(entryOf(), null);
    expect(entry).toEqual(entryOf());
    expect(read('notes')).toContain('could not read revert PR #901');
    expect(read('act')).toBe('');
  });

  it.each(['MERGED', 'CLOSED'])('stores that the PR is %s', (state) => {
    const { entry } = run(entryOf(), node({ state }));
    expect(entry.revert.state).toBe(state.toLowerCase());
    expect(entry.revert.pr).toBe(901);
    expect(read('act')).toBe('');
  });

  it('stores the verdict of a refusal and enqueues nothing', () => {
    const { entry } = run(
      entryOf(),
      node({
        commits: {
          totalCount: 1,
          nodes: [{ commit: { statusCheckRollup: { state: 'PENDING' } } }]
        }
      })
    );
    expect(entry.revert.verdict).toBe('checks pending');
    expect(entry.revert).not.toHaveProperty('autoMerge');
    expect(read('act')).toBe('');
    expect(read('notices')).toBe('');
  });

  it('refuses a PR that holds a path, as the hold list says', () => {
    const path = 'tools/cdwr/agent-queue/run.sh';
    const { entry } = run(
      entryOf({ ...REVERT, files: [path] }),
      node({ files: { pageInfo: { hasNextPage: false }, nodes: [{ path }] } })
    );
    expect(entry.revert.verdict).toBe(
      `${path} matches tools/cdwr/agent-queue/** (kernel)`
    );
    expect(read('act')).toBe('');
  });

  it('enqueues a PR the verdict lets through, once, with its node and head', () => {
    const { entry } = run(entryOf());
    expect(lines('act')).toEqual(['merge 901 PR_rev1 r1']);
    expect(entry.revert.autoMerge).toEqual({
      at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
      oid: 'r1',
      ok: true
    });
    expect(entry.revert.verdict).toBeNull();
    expect(lines('notices')).toEqual([
      'info watch COD-5: revert PR 901 merging on its own'
    ]);
    // Enqueued, it is never read or enqueued again
    run(entry);
    expect(lines('act')).toHaveLength(1);
    expect(lines('gh-calls')).toHaveLength(1);
  });

  it('stores a refused enqueue with its reason, tells Håkan and never retries', () => {
    writeFileSync(join(root, 'act-fail'), '');
    const { entry } = run(entryOf());
    expect(lines('act')).toEqual(['merge 901 PR_rev1 r1']);
    expect(entry.revert.autoMerge).toEqual({
      at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
      oid: 'r1',
      ok: false,
      why: 'GitHub said no'
    });
    const notices = lines('notices');
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatch(/^action watch COD-5: /);
    expect(notices[0]).toContain(
      'revert PR 901 could not join the merge queue: GitHub said no'
    );
    run(entry);
    expect(lines('act')).toHaveLength(1);
  });
});

describe('run.sh open_revert', () => {
  const cutFn = (name: string) =>
    SCRIPT.slice(
      SCRIPT.indexOf(`${name}() {`),
      SCRIPT.indexOf('\n}\n', SCRIPT.indexOf(`${name}() {`)) + 3
    );
  const source = cutFn('open_revert');
  requireTools('zsh', 'jq', 'git');
  let root: string;
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';

  // The identity app_session would give, and no config of the machine
  const GIT_ENV = {
    ...process.env,
    GIT_AUTHOR_NAME: 'cdwr-bot',
    GIT_AUTHOR_EMAIL: 'bot@example.com',
    GIT_COMMITTER_NAME: 'cdwr-bot',
    GIT_COMMITTER_EMAIL: 'bot@example.com',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1'
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8' }).trim();
  const commit = (repo: string, file: string, text: string, msg: string) => {
    writeFileSync(join(repo, file), text);
    git(repo, 'add', file);
    git(repo, 'commit', '-q', '-m', msg);
  };

  let origin: string;
  let repo: string;
  let sha: string;
  let before: string;
  const BRANCH = () => `revert-cod-5-${sha.slice(0, 7)}`;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'open-revert-'));
    origin = join(root, 'origin.git');
    repo = join(root, 'repo');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], {
      env: GIT_ENV
    });
    execFileSync('git', ['clone', '-q', origin, repo], {
      env: GIT_ENV,
      stdio: 'ignore'
    });
    git(repo, 'switch', '-q', '-c', 'main');
    for (const f of ['a.txt', 'b.txt', 'c.txt']) {
      writeFileSync(join(repo, f), `${f} 0\n`);
    }
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'initial');
    git(repo, 'push', '-q', 'origin', 'main');
    before = git(repo, 'rev-parse', 'HEAD^{tree}');
    // The PR: two commits on main, the second is the merge commit
    commit(repo, 'a.txt', 'a.txt 1\n', 'feat: a');
    commit(repo, 'b.txt', 'b.txt 1\n', 'feat: b');
    git(repo, 'push', '-q', 'origin', 'main');
    sha = git(repo, 'rev-parse', 'HEAD');
    writeFileSync(join(root, 'gh-commits'), '2\n');
    writeFileSync(join(root, 'gh-files'), 'a.txt\nb.txt\n');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const run = (entry: unknown = { pr: 754, mergeCommit: sha }) => {
    writeFileSync(join(root, 'entry.json'), JSON.stringify(entry));
    const script = [
      `ROOT="${root}"; HOME_DIR="${root}"; REPO="${repo}"`,
      // The app's session has its own spec; here it succeeds, or fails while app-fail exists
      'app_env() { [[ -f "$ROOT/app-fail" ]] && return 1; return 0; }',
      'app_session() { return 0; }',
      // gh answers the two reads of the PR and prints the new PR's url, logging every call
      'gh() {',
      '  print -r -- "$*" >> "$ROOT/gh-calls"',
      '  case "$*" in',
      '    "api repos/codeware-sthlm/cdwr/pulls/754 --jq .commits") cat "$ROOT/gh-commits" ;;',
      '    "api --paginate repos/codeware-sthlm/cdwr/pulls/754/files?per_page=100 --jq "*) cat "$ROOT/gh-files" ;;',
      '    "pr create "*) local a; for a in "$@"; do print -r -- "ARG: $a"; done > "$ROOT/gh-create"; print -r -- https://github.com/codeware-sthlm/cdwr/pull/901 ;;',
      '    *) return 1 ;;',
      '  esac',
      '}',
      source,
      'open_revert COD-5 "$(cat "$ROOT/entry.json")"'
    ].join('\n');
    const res = spawnSync('zsh', ['-c', script], {
      encoding: 'utf8',
      env: GIT_ENV
    });
    return {
      res,
      record: JSON.parse(res.stdout.trim().split('\n').pop() ?? 'null') as {
        sha: string;
        pr: number | null;
        branch: string;
        oid: string | null;
        files: string[];
        at: string;
        outcome: string;
      }
    };
  };
  const pushedBranches = () =>
    git(
      origin,
      'for-each-ref',
      '--format=%(refname:short)',
      'refs/heads/revert-*'
    );
  const scratchGone = () => {
    expect(existsSync(join(root, 'revert', sha.slice(0, 7)))).toBe(false);
    expect(git(repo, 'worktree', 'list').split('\n')).toHaveLength(1);
  };

  it('opens one revert commit of the PR, pushes it and opens the PR as the app', () => {
    const { record } = run();
    expect(record).toMatchObject({
      outcome: 'opened',
      pr: 901,
      branch: BRANCH(),
      sha,
      files: ['a.txt', 'b.txt']
    });
    const head = git(origin, 'rev-parse', `refs/heads/${BRANCH()}`);
    expect(record.oid).toBe(head);
    // One commit on top of main, whose tree is the one before the PR
    expect(git(origin, 'rev-list', '--count', `main..${head}`)).toBe('1');
    expect(git(origin, 'rev-parse', `${head}^`)).toBe(sha);
    expect(git(origin, 'rev-parse', `${head}^{tree}`)).toBe(before);
    expect(git(origin, 'log', '-1', '--format=%s', head)).toBe(
      'revert(repo): undo pr 754, its deploy failed the health check'
    );
    scratchGone();
  });

  it('opens the PR from the pushed branch, naming the ticket and closing nothing', () => {
    run();
    const create = read('gh-create');
    expect(create).toContain(`ARG: ${BRANCH()}`);
    expect(create).toContain('ARG: --base\nARG: main');
    expect(create).toContain('https://linear.app/codeware/issue/COD-5');
    expect(create).not.toMatch(/closes/i);
    expect(create).not.toContain('Closes');
  });

  it('refuses a PR whose files are not those of the commits before the merge commit', () => {
    writeFileSync(join(root, 'gh-files'), 'a.txt\nc.txt\n');
    const { record } = run();
    expect(record.outcome).toBe(
      "the commits before the merge commit are not the PR's"
    );
    expect(record.pr).toBeNull();
    expect(record.oid).toBeNull();
    expect(pushedBranches()).toBe('');
    expect(read('gh-create')).toBe('');
    scratchGone();
  });

  it('refuses a commit count that does not match the files', () => {
    writeFileSync(join(root, 'gh-commits'), '1\n');
    const { record } = run();
    expect(record.pr).toBeNull();
    expect(record.outcome).not.toBe('opened');
    expect(pushedBranches()).toBe('');
    scratchGone();
  });

  it('refuses a revert that does not apply cleanly, with nothing pushed', () => {
    // A later commit on main edits a.txt again
    commit(repo, 'a.txt', 'a.txt 2\n', 'feat: a again');
    git(repo, 'push', '-q', 'origin', 'main');
    const { record } = run();
    expect(record.outcome).toBe('the revert does not apply cleanly');
    expect(record.pr).toBeNull();
    expect(pushedBranches()).toBe('');
    expect(read('gh-create')).toBe('');
    scratchGone();
  });

  it('refuses without a GitHub app, before any read', () => {
    writeFileSync(join(root, 'app-fail'), '');
    const { record } = run();
    expect(record.outcome).toBe('no GitHub app');
    expect(record.pr).toBeNull();
    expect(read('gh-calls')).toBe('');
    expect(pushedBranches()).toBe('');
  });

  it.each([
    ['no merge commit', { pr: 754, mergeCommit: null }],
    ['no PR', { pr: null, mergeCommit: 'a'.repeat(40) }]
  ])('refuses an entry with %s', (_name, entry) => {
    const { record } = run(entry);
    expect(record.outcome).toBe('no merge commit or PR to revert');
    expect(record.pr).toBeNull();
    expect(read('gh-calls')).toBe('');
  });
});

describe('run.sh copilot_request', () => {
  const source = SCRIPT.slice(
    SCRIPT.indexOf('copilot_request() {'),
    SCRIPT.indexOf('\n}\n', SCRIPT.indexOf('copilot_request() {')) + 3
  );
  requireTools('zsh');

  // app: whether the app's token is there; token: Håkan's token, or none; added: the identity
  // whose request GitHub turns into a Copilot request
  // The calls go to a log, since copilot_request keeps the request's output as its reason
  const request = (app: boolean, token: string, added: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'copilot-request-'));
    const log = join(dir, 'log');
    const script = [
      `gh_identity() { ${app ? 'export GH_TOKEN=app; return 0' : 'return 1'}; }`,
      `copilot_token() { print -r -- "${token}"; }`,
      `gh() { print -r -- "gh \${GH_TOKEN:-login}" >> "${log}"; }`,
      `copilot_asked() { print -r -- "asked \${GH_TOKEN:-login}" >> "${log}"; [[ "\${GH_TOKEN:-}" == "${added}" ]]; }`,
      source,
      'out="$(copilot_request 42)"; print -r -- "rc=$? out=$out"'
    ].join('\n');
    const r = spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
    const calls = existsSync(log) ? readFileSync(log, 'utf8') : '';
    rmSync(dir, { recursive: true, force: true });
    return { stdout: r.stdout, calls };
  };

  it('reads the token from the vault file, through unexported_env', () => {
    const dir = mkdtempSync(join(tmpdir(), 'copilot-token-'));
    writeFileSync(join(dir, 'vault.env'), 'AGENT_COPILOT_TOKEN=vault-tok\n');
    const fn = (name: string) =>
      SCRIPT.match(
        new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
      )?.[0] ?? '';
    const script = [
      `REPO="${dir}"`,
      fn('unexported_env'),
      SCRIPT.match(/^copilot_token\(\) \{.*\}$/m)?.[0] ?? '',
      'unexported_env AGENT_COPILOT_TOKEN',
      'print -r -- "$(copilot_token)|$(env | grep -c vault-tok)"'
    ].join('\n');
    const r = spawnSync('zsh', ['-c', script], {
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'] ?? '',
        AGENT_QUEUE_VAULT_FILE: join(dir, 'vault.env')
      }
    });
    rmSync(dir, { recursive: true, force: true });
    expect(r.stdout).toBe('vault-tok|0\n');
  });

  it('asks as the app and stops there when it worked', () => {
    const r = request(true, 'tok', 'app');
    expect(r.stdout).toBe('rc=0 out=\n');
    expect(r.calls).toBe('gh app\nasked app\n');
  });

  it('falls back on the token when the app adds no Copilot', () => {
    const r = request(true, 'tok', 'tok');
    expect(r.stdout).toBe('rc=0 out=\n');
    expect(r.calls).toBe('gh app\nasked app\ngh tok\nasked tok\n');
  });

  it('falls back on the token when there is no app', () => {
    const r = request(false, 'tok', 'tok');
    expect(r.stdout).toBe('rc=0 out=\n');
    expect(r.calls).toBe('gh tok\nasked tok\n');
  });

  it('gives a one-line reason whole, not its first letter', () => {
    const r = request(true, '', 'tok');
    expect(r.stdout).toBe(
      'rc=1 out=GitHub did not add Copilot as a reviewer\n'
    );
  });

  it('never asks as the signed-in user', () => {
    const r = request(false, '', 'login');
    expect(r.stdout).toBe('rc=1 out=no GitHub app\n');
    expect(r.calls).toBe('');
  });
});

describe('run.sh watch_renovate', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  const source = SCRIPT.slice(
    SCRIPT.indexOf("read -r -d '' RENOVATE_TICKETS"),
    SCRIPT.indexOf('\n}\n', SCRIPT.indexOf('watch_renovate() {')) + 3
  );
  requireTools('zsh', 'jq');
  let root: string;

  const PRS = [
    {
      number: 754,
      title: 'chore(deps): update zod',
      url: 'https://github.com/codeware-sthlm/cdwr/pull/754',
      headRefOid: 'abc',
      mergeable: 'MERGEABLE',
      statusCheckRollup: [{ conclusion: 'FAILURE' }],
      commits: []
    }
  ];

  const WAITS_SH = fileURLToPath(
    new URL('../../../agent-queue/waits.sh', import.meta.url)
  );

  // Runs watch_renovate with the real gh_read over a fake gh and Linear; `prs` is what gh pr list
  // answers (a string as it is), `gh` replaces the fake gh's body, `token` sets an App token
  const run = (
    prs: unknown,
    linear: unknown = { data: { issues: { nodes: [] } } },
    { gh, token }: { gh?: string; token?: boolean } = {}
  ) => {
    writeFileSync(
      join(root, 'prs.json'),
      typeof prs === 'string' ? prs : JSON.stringify(prs)
    );
    writeFileSync(join(root, 'linear.json'), JSON.stringify(linear));
    const script = [
      `ROOT="${root}"; HOME_DIR="${root}"; LOGS="${root}"`,
      `source "${WAITS_SH}"`,
      token ? 'export GH_TOKEN=ghs_x GITHUB_TOKEN=ghs_x' : 'unset GH_TOKEN',
      `note() { print -r -- "$*" >> "$ROOT/notes"; }`,
      `record() { print -r -- "$*" >> "$ROOT/records"; }`,
      `notice() { print -r -- "$*" >> "$ROOT/notices"; }`,
      `watch() { jq -L "${DIR}" "$@"; }`,
      'watch_err() { :; }',
      'gh_identity_or_note() { :; }',
      `gh() { ${gh ?? 'print -r -- "$*" >> "$ROOT/gh"; cat "$ROOT/prs.json"'}; }`,
      'linear() { cat "$ROOT/linear.json"; }',
      source,
      'watch_renovate; print -r -- "rc=$?"'
    ].join('\n');
    return spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
  };
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'watch-renovate-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('is found in run.sh', () => {
    expect(source).toContain('watch_renovate() {');
    expect(source).toContain("read -r -d '' RENOVATE_TICKETS");
  });

  it('reads only: the PR list and the renovate tickets', () => {
    expect(source).toContain('gh_read gh pr list --repo codeware-sthlm/cdwr');
    expect(source).toContain('--author app/renovate');
    expect(source).toContain('labels: { some: { name: { eq: "renovate" } } }');
    expect(source).not.toContain('mutation');
  });

  it("asks for few enough PRs to stay under GitHub's 500k node limit", () => {
    const limit = Number(source.match(/renovate_limit=(\d+)/)?.[1]);
    expect(limit).toBe(30);
    expect(source).toContain('--limit "$renovate_limit"');
    expect(source).not.toContain('--limit 100');
    // gh asks for 100 commits per PR and 100 authors per commit
    expect(limit * 100 * 100).toBeLessThan(500_000);
  });

  it('passes the limit to gh pr list', () => {
    run(PRS);
    expect(read('gh')).toContain('--limit 30');
  });

  it('warns on a full page and still writes renovate.json', () => {
    const full = Array.from({ length: 30 }, (_, i) => ({
      ...PRS[0],
      number: 700 + i
    }));
    const result = run(full);
    expect(result.stdout).toContain('rc=0');
    expect(read('notes')).toContain(
      'warn: renovate: 30 open Renovate PRs, the page limit; older ones are not read'
    );
    expect(read('records')).toContain('warn  renovate: PR page limit reached');
    expect(Object.keys(JSON.parse(read('renovate.json')))).toHaveLength(30);
  });

  it('does not warn below the page limit', () => {
    run(PRS);
    expect(read('notes')).not.toContain('page limit');
  });

  it('runs after watch_prs and before close_parents, never on --check', () => {
    const block =
      SCRIPT.match(
        /if ! \$check; then\n {2}watched=true\n {2}err="\$\(watch_prs\)"[\s\S]*?\nfi\n/
      )?.[0] ?? '';
    const prs = block.indexOf('watch_prs)');
    const ren = block.indexOf('watch_renovate)');
    const close = block.indexOf('close_parents)');
    expect(prs).toBeGreaterThan(-1);
    expect(ren).toBeGreaterThan(prs);
    expect(close).toBeGreaterThan(ren);
  });

  it('writes renovate.json from the first run without a notice', () => {
    const result = run(PRS);
    expect(result.stdout).toContain('rc=0');
    expect(read('notices')).toBe('');
    expect(JSON.parse(read('renovate.json'))['754'].state).toBe('failing');
  });

  it('writes renovate.json from renovate_step and notices a broken PR', () => {
    writeFileSync(join(root, 'renovate.json'), '{}');
    const result = run(PRS);
    expect(result.stdout).toContain('rc=0');
    expect(read('gh')).toContain('pr list');
    const state = JSON.parse(read('renovate.json'));
    expect(state['754']).toMatchObject({
      pr: 754,
      state: 'failing',
      ticket: null
    });
    expect(read('notices')).toBe(
      'info watch Renovate PR #754 has failing checks: chore(deps): update zod\n'
    );
  });

  it('sends no second notice while the state holds', () => {
    writeFileSync(join(root, 'renovate.json'), '{}');
    run(PRS);
    rmSync(join(root, 'notices'));
    const result = run(PRS);
    expect(result.stdout).toContain('rc=0');
    expect(read('notices')).toBe('');
    expect(JSON.parse(read('renovate.json'))['754'].state).toBe('failing');
  });

  it('sends no notice when renovate.json cannot be written', () => {
    writeFileSync(join(root, 'renovate.json'), '{}');
    mkdirSync(join(root, 'renovate.json.tmp'));
    const result = run(PRS);
    expect(result.stdout).toContain('could not write renovate.json');
    expect(result.stdout).toContain('rc=1');
    expect(read('notices')).toBe('');
    expect(read('renovate.json')).toBe('{}');
  });

  it('records the failure as a warn in the run', () => {
    expect(SCRIPT).toContain(
      'record warn "" "renovate watch failed: ${err:-unknown}"'
    );
  });

  it('leaves renovate.json as it was when the answer is no list', () => {
    writeFileSync(join(root, 'renovate.json'), '{}');
    run(PRS);
    const before = read('renovate.json');
    const result = run({ not: 'an array' });
    expect(result.stdout).toContain('not a list: {"not":"an array"}\n');
    expect(result.stdout).toContain('rc=1');
    expect(read('renovate.json')).toBe(before);
  });

  it('names an empty or long answer on one line, cut to 80 characters', () => {
    expect(run('').stdout).toContain('not a list: (empty)\n');
    const long = `<html>\r\n\t${'x'.repeat(100)}`;
    expect(run(long).stdout).toContain(
      `not a list: <html>   ${'x'.repeat(71)}\n`
    );
  });

  it("names gh's first error line and leaves renovate.json as it was", () => {
    writeFileSync(join(root, 'renovate.json'), '{}');
    const result = run(PRS, undefined, {
      gh: `print -ru2 -- "  HTTP 403: Resource not accessible by integration"; print -ru2 -- "second line"; return 1`
    });
    expect(result.stdout).toContain(
      'GitHub: HTTP 403: Resource not accessible by integration\nrc=1'
    );
    expect(read('renovate.json')).toBe('{}');
  });

  it('says when gh failed without a word', () => {
    const result = run(PRS, undefined, { gh: 'return 1' });
    expect(result.stdout).toContain('GitHub: (no stderr)\nrc=1');
  });

  it("names both attempts' errors when the signed-in fallback fails too", () => {
    const result = run(PRS, undefined, {
      token: true,
      gh: `[[ -n "\${GH_TOKEN:-}" ]] && { print -ru2 -- "HTTP 403: app"; return 1; }; print -ru2 -- "To get started with GitHub CLI, please run: gh auth login"; return 4`
    });
    expect(result.stdout).toContain(
      'GitHub: HTTP 403: app; as user: To get started with GitHub CLI, please run: gh auth login\nrc=1'
    );
    expect(read('notes')).toContain(
      'warn: GitHub read fell back to the signed-in user'
    );
  });

  it('cuts each error line to 120 characters', () => {
    const result = run(PRS, undefined, {
      gh: `print -ru2 -- "${'e'.repeat(150)}"; return 1`
    });
    expect(result.stdout).toContain(`GitHub: ${'e'.repeat(120)}\nrc=1`);
  });

  it('reads nothing more when the fallback succeeds', () => {
    const result = run(PRS, undefined, {
      token: true,
      gh: `[[ -n "\${GH_TOKEN:-}" ]] && { print -ru2 -- "HTTP 403: app"; return 1; }; cat "$ROOT/prs.json"`
    });
    expect(result.stdout).toContain('rc=0');
    expect(JSON.parse(read('renovate.json'))['754'].state).toBe('failing');
  });
});

describe('run.sh session files from another host', () => {
  const loop =
    SCRIPT.match(
      /^ {4}for f in "\$SESSIONS"\/\*\.json\(N\); do\n[\s\S]*?\n {4}done\n/m
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let root: string;

  // A session file as the Mac mirrors it: its pid belongs to the other machine
  const session = (id: string, ageSeconds: number, host = 'mac') => {
    const lastSeen = new Date(Date.now() - ageSeconds * 1000).toISOString();
    writeFileSync(
      join(root, `${id}.json`),
      JSON.stringify({ host, pid: 1, state: 'waiting', lastSeen })
    );
  };

  // Runs the file loop with this machine called `agent`; prints the kept items
  const sweep = () => {
    const script = [
      'set -uo pipefail',
      'host_id() { print agent; }',
      'sweep() {',
      `  local SESSIONS="${root}" f w pid wpid`,
      '  local -a items=()',
      loop,
      '  print -r -- "${(j:|:)items}"',
      '}',
      'sweep'
    ].join('\n');
    return spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'remote-session-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('is found in run.sh', () => {
    expect(loop).toContain('remote=true');
  });

  it('keeps a fresh waiting file, with unknown liveness', () => {
    session('fresh', 60);
    const result = sweep();
    expect(existsSync(join(root, 'fresh.json'))).toBe(true);
    const item = JSON.parse(result.stdout.trim());
    expect(item).toMatchObject({
      state: 'waiting',
      pidAlive: null,
      watcherAlive: null
    });
  });

  it('deletes a file older than 24 h', () => {
    session('stale', 86400 + 3600);
    const result = sweep();
    expect(existsSync(join(root, 'stale.json'))).toBe(false);
    expect(result.stdout.trim()).toBe('');
  });
});

describe('run.sh woken by the listener', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh');
  let home: string;

  const live = (file: unknown) => {
    if (file !== undefined)
      writeFileSync(
        join(home, 'listener.json'),
        typeof file === 'string' ? file : JSON.stringify(file)
      );
    return spawnSync(
      'zsh',
      [
        '-c',
        [`HOME_DIR="${home}"`, fn('listener_live'), 'listener_live'].join('\n')
      ],
      { encoding: 'utf8' }
    ).status;
  };
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'listener-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('reads the listener as live only on a fresh live beat', () => {
    expect(live({ state: 'live', lastBeat: ago(5_000) })).toBe(0);
    expect(live({ state: 'live', lastBeat: ago(180_000) })).not.toBe(0);
    expect(live({ state: 'down', lastBeat: ago(5_000) })).not.toBe(0);
    expect(live('not json')).not.toBe(0);
  });

  it('reads no listener as not live', () => {
    expect(live(undefined)).not.toBe(0);
  });

  it('says live and the fallback in the job line on the container', () => {
    expect(fn('job_line')).toContain(
      'out="Job: live · fallback $(( RUN_FALLBACK_SECONDS / 60 )) min"'
    );
  });

  it('names the commit the image was built from, when it has one', () => {
    const job = (sha?: string) =>
      spawnSync(
        'zsh',
        [
          '-c',
          [
            `REPO="${home}"`,
            'AGENT_QUEUE_HOST=container',
            'RUN_INTERVAL_SECONDS=600',
            // The agent image exports its own sha, so the unset case clears it
            sha === undefined
              ? 'unset AGENT_IMAGE_SHA'
              : `AGENT_IMAGE_SHA='${sha}'`,
            fn('job_line'),
            'job_line'
          ].join('\n')
        ],
        { encoding: 'utf8' }
      ).stdout.trim();

    expect(job('0123456789abcdef0123456789abcdef01234567')).toBe(
      'Job: every 10 min · image sha-0123456 unknown'
    );
    expect(job()).toBe('Job: every 10 min · image unknown');
    expect(job('not-a-sha')).toBe('Job: every 10 min · image unknown');
  });

  it('compares every queue file against main in the job line', () => {
    const loop = /for f in ([^;\n]+); do\n\s+theirs=/.exec(fn('job_line'))?.[1];
    expect(loop?.split(' ').sort()).toEqual([...QUEUE_FILES].sort());
  });

  it('records the interval and the version from either job line', () => {
    const run = fn('record_run');
    expect(run).toContain(`'(every|fallback) ([0-9]+) min'`);
    expect(run).toContain('version="${jl##* · }"');
  });

  it('reads Linear history at most once per 10 min on a woken run', () => {
    const activity = fn('record_activity');
    expect(SCRIPT).toContain(
      'wake=false; [[ "${1:-}" == "--wake" ]] && wake=true'
    );
    expect(activity).toMatch(
      /if \$wake; then[\s\S]*>= 600 \)\) \|\| \{ : > "\$owed"; return 0; \}/
    );
    // The stamp moves only after a read that went through
    expect(activity.indexOf('date +%s > "$stamp"')).toBeGreaterThan(
      activity.indexOf("rows_json=\"$(jq -ce '.result.rows'")
    );
  });
});

// A session reads job.json to learn whether the installed scripts that denied it are behind main
describe('run.sh job.json', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh');
  const FILES = [
    'run.sh',
    'lib.sh',
    'waits.sh',
    'watch.jq',
    'guard.jq',
    'implement.sh',
    'github-app.sh',
    'notify.sh',
    'checkin.sh',
    'telemetry.sh',
    'deploy-gate.sh',
    'capabilities.sh',
    'capabilities.jq',
    'guard-config.sh',
    'linear-tools.txt',
    'hold-paths.txt'
  ];
  let root: string;
  let repo: string;
  let home: string;

  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
      { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();

  // origin/main carries every script and the interval; the installed copies match it
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'job-json-'));
    repo = join(root, 'repo');
    home = join(root, 'home');
    const dir = join(repo, 'tools/cdwr/agent-queue');
    mkdirSync(dir, { recursive: true });
    mkdirSync(join(repo, 'tools/cdwr/src/commands/agent'), { recursive: true });
    mkdirSync(home);
    writeFileSync(
      join(repo, 'tools/cdwr/src/commands/agent/agent.logic.ts'),
      `export const RUN_INTERVAL_SECONDS = 600;\n`
    );
    for (const f of FILES) {
      writeFileSync(join(dir, f), `# ${f}\n`);
      writeFileSync(join(home, f), `# ${f}\n`);
    }
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-qm', 'main');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const run = (check = false) => {
    const res = spawnSync(
      'zsh',
      [
        '-c',
        [
          `REPO="${repo}"`,
          `HOME_DIR="${home}"`,
          `check=${check}`,
          'AGENT_QUEUE_HOST=container',
          'RUN_INTERVAL_SECONDS=600',
          'unset RUN_FALLBACK_SECONDS',
          "AGENT_IMAGE_SHA='0123456789abcdef0123456789abcdef01234567'",
          SCRIPT.match(/^INTERVAL_SED=.*$/m)?.[0] ?? '',
          'job_kind="" job_differs=null job=""',
          fn('listener_live'),
          fn('job_line'),
          fn('job_state'),
          'job_state',
          'print -r -- "$job"'
        ].join('\n')
      ],
      { encoding: 'utf8' }
    );
    const file = join(home, 'job.json');
    return {
      line: res.stdout.trim(),
      json: existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
    };
  };

  it('writes job_state on exit, before the rows that reuse its line', () => {
    const exit = fn('on_exit');
    expect(exit.indexOf('job_state')).toBeGreaterThan(0);
    expect(exit.indexOf('job_state')).toBeLessThan(
      exit.indexOf('record_queue_state')
    );
    expect(fn('record_run')).toContain('jl="$job"');
    expect(fn('record_queue_state')).toContain('jl="$(queue_job_line)"');
  });

  const zsh = (script: string, env: Record<string, string> = {}) =>
    spawnSync('zsh', ['-c', script], {
      encoding: 'utf8',
      env: { ...process.env, ...env }
    }).stdout.trim();

  describe('spent_today', () => {
    const today = () => new Date().toLocaleDateString('sv-SE').slice(0, 10);
    const spent = (rows?: string) => {
      if (rows !== undefined)
        writeFileSync(join(home, 'implement-spend.jsonl'), rows);
      return zsh(
        [`HOME_DIR="${home}"`, fn('spent_today'), 'spent_today'].join('\n')
      );
    };
    const row = (day: string, cost: number) =>
      `${JSON.stringify({ day, cost })}\n`;

    it('is 0 without a ledger', () => {
      expect(spent()).toBe('0');
    });

    it("sums today's rows only", () => {
      expect(
        spent(row(today(), 1.5) + row(today(), 2) + row('2000-01-01', 99))
      ).toBe('3.5');
    });

    it('reads a negative day as 0', () => {
      expect(spent(row(today(), -3) + row(today(), 1))).toBe('0');
    });

    it('is null for an unreadable ledger', () => {
      expect(spent('not json\n')).toBe('null');
    });
  });

  describe('queue_job_line', () => {
    const line = (opts: {
      job?: string;
      spent?: string;
      cap?: string;
      paused?: boolean;
    }) =>
      zsh(
        [
          `job='${opts.job ?? 'Job: every 10 min · image sha-0123456'}'`,
          `paused=${opts.paused ?? false}`,
          `spent_today() { print -r -- ${opts.spent ?? '0'}; }`,
          `implement_cap() { print -r -- ${opts.cap ?? '40'}; }`,
          fn('queue_job_line'),
          'queue_job_line'
        ].join('\n')
      );

    it('appends the effort with two decimals', () => {
      expect(line({ spent: '12.3' })).toBe(
        'Job: every 10 min · image sha-0123456 · effort $12.30 of $40'
      );
      expect(line({ spent: '0' })).toBe(
        'Job: every 10 min · image sha-0123456 · effort $0.00 of $40'
      );
    });

    it('omits the effort when the spend or the cap is unknown', () => {
      const bare = 'Job: every 10 min · image sha-0123456';
      expect(line({ spent: 'null' })).toBe(bare);
      expect(line({ cap: 'null' })).toBe(bare);
    });

    it('appends the pause last', () => {
      expect(line({ spent: '1', paused: true })).toBe(
        'Job: every 10 min · image sha-0123456 · effort $1.00 of $40 · paused'
      );
      expect(line({ cap: 'null', paused: true })).toBe(
        'Job: every 10 min · image sha-0123456 · paused'
      );
    });

    it('prints nothing for an empty job line', () => {
      expect(line({ job: '', paused: true })).toBe('');
    });
  });

  describe('implement_cap', () => {
    const cap = (value?: string, file?: string) => {
      rmSync(join(home, 'implement-cap'), { force: true });
      if (file !== undefined) writeFileSync(join(home, 'implement-cap'), file);
      return zsh(
        [`HOME_DIR="${home}"`, fn('implement_cap'), 'implement_cap'].join('\n'),
        value === undefined ? {} : { AGENT_QUEUE_IMPLEMENT_CAP_USD: value }
      );
    };

    it('defaults to 40 and reads a number', () => {
      expect(cap('')).toBe('40');
      expect(cap('12.5')).toBe('12.5');
    });

    it('is null for a non-number', () => {
      expect(cap('lots')).toBe('null');
    });

    it('prefers the file the desk sets, 0 included', () => {
      expect(cap('12.5', '0\n')).toBe('0');
      expect(cap('12.5', '25\n')).toBe('25');
      expect(cap(undefined, ' 7.5 ')).toBe('7.5');
    });

    it('falls back to the env, then 40, when the file is not a number', () => {
      expect(cap('12.5', 'x')).toBe('12.5');
      expect(cap(undefined, 'x')).toBe('40');
      expect(cap(undefined)).toBe('40');
    });
  });

  describe('queue_limit', () => {
    const LIB = readFileSync(
      fileURLToPath(new URL('../../../agent-queue/lib.sh', import.meta.url)),
      'utf8'
    );
    const limit = (file?: string) => {
      rmSync(join(home, 'limit'), { force: true });
      if (file !== undefined) writeFileSync(join(home, 'limit'), file);
      const body = LIB.match(/^queue_limit\(\) \{\n[\s\S]*?\n\}\n/m)?.[0] ?? '';
      return zsh([body, `queue_limit "${home}"`].join('\n'));
    };

    it('reads a whole number from 1 to 20', () => {
      expect(limit('3\n')).toBe('3');
      expect(limit(' 20 ')).toBe('20');
      expect(limit('1')).toBe('1');
    });

    it('is 5 without a file', () => {
      expect(limit()).toBe('5');
    });

    it.each(['0', '21', 'abc', '2.5', '', '-3'])('is 5 for %j', (value) => {
      expect(limit(value)).toBe('5');
    });
  });

  it('says nothing differs when the copies match', () => {
    const { line, json } = run();
    expect(line).toBe('Job: every 10 min · image sha-0123456');
    expect(json).toMatchObject({
      host: 'container',
      kind: 'image sha-0123456',
      imageSha: '0123456789abcdef0123456789abcdef01234567',
      line,
      differs: []
    });
    expect(json.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  });

  it('names implement.sh when its installed copy differs', () => {
    writeFileSync(join(home, 'implement.sh'), '# an older implement.sh\n');
    const { line, json } = run();
    expect(line).toBe(
      'Job: every 10 min · image sha-0123456 out of date (implement.sh)'
    );
    expect(json.differs).toEqual(['implement.sh']);
  });

  it('keeps the kind with null when main cannot be read', () => {
    git('update-ref', '-d', 'refs/remotes/origin/main');
    const { line, json } = run();
    expect(line).toBe('Job: every 10 min · image sha-0123456 unknown');
    expect(json).toMatchObject({ kind: 'image sha-0123456', differs: null });
  });

  it('writes nothing under --check', () => {
    expect(run(true).json).toBeNull();
  });
});

describe('run.sh watch.jq errors', () => {
  requireTools('zsh');
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';

  // A failure note without jq's reason can't be diagnosed after the fact
  it('adds the reason to every watch.jq failure', () => {
    const failures = SCRIPT.split('\n')
      .filter((line) => !line.trim().startsWith('#'))
      .filter((line) => line.includes('watch.jq failed'));
    expect(failures.length).toBeGreaterThanOrEqual(6);
    for (const line of failures) expect(line).toMatch(/watch_err|\$why/);
  });

  it("prints jq's first error line after a failure, nothing after a success", () => {
    const dir = mkdtempSync(join(tmpdir(), 'run-sh-watch-err-'));
    try {
      writeFileSync(join(dir, 'watch.jq'), `def long: ${'x'.repeat(200)};\n`);
      const body = [
        'set -euo pipefail',
        `HOME_DIR="${dir}" LOGS="${dir}" WATCH_DIR="${dir}"`,
        fn('watch'),
        fn('watch_err'),
        'out="$(watch -n \'include "watch"; long\')" || print -r -- "fail:$(watch_err)|"',
        'out="$(watch -n 1)"; print -r -- "ok:$(watch_err)|"'
      ].join('\n');
      const result = spawnSync('zsh', ['-c', body], { encoding: 'utf8' });
      const [fail, ok] = result.stdout.trim().split('\n');
      expect(fail).toMatch(/^fail: \(jq: error.*\)\|$/);
      // The body is cut to 120 characters
      expect(fail?.length).toBe('fail: ()|'.length + 120);
      expect(ok).toBe('ok:|');
      // An unchecked call still leaves the error in the job's stderr
      expect(result.stderr).toMatch(/^jq: error/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('run.sh audit', () => {
  requireTools('zsh');
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';

  it('adds the audit, the tree and the requests to the view, and keeps the view when they fail', () => {
    expect(SCRIPT).toContain(
      'audit($now; $watch; $launch; $runnable; $wide[0])'
    );
    expect(SCRIPT).toContain('tree($now; $watch; $gaps[0]; $order; $wide[0])');
    expect(SCRIPT).toContain(
      'warn: audit: watch.jq failed$carried$(watch_err)'
    );
    expect(SCRIPT).toContain('requests($now; ($a + [ $wide[0][]');
    expect(SCRIPT).toContain('{ audit: $a[0], tree: $t[0] }');
    expect(SCRIPT).toContain('{ audit, tree }');
    expect(SCRIPT).toContain('kept the previous audit and tree');
    expect(SCRIPT).toContain('{ requests: $r[0] }');
    expect(SCRIPT).toContain('{ requests: ($p[0].requests // []) }');
    expect(SCRIPT).toContain('warn: requests: watch.jq failed$(watch_err)');
    expect(SCRIPT).toContain('audit_notices "$queue_view"');
  });

  describe('tree_wide', () => {
    let home: string;
    beforeEach(() => {
      home = mkdtempSync(join(tmpdir(), 'tree-wide-'));
    });
    afterEach(() => rmSync(home, { recursive: true, force: true }));

    const cached = JSON.stringify({
      nodes: [{ identifier: 'COD-1' }],
      truncated: false
    });
    const fresh = JSON.stringify({
      nodes: [{ identifier: 'COD-2' }],
      truncated: false
    });
    const truncated = JSON.stringify({
      nodes: [{ identifier: 'COD-2' }, { identifier: 'COD-3' }],
      truncated: true
    });
    const lines = (name: string) => {
      try {
        return readFileSync(join(home, name), 'utf8')
          .split('\n')
          .filter(Boolean);
      } catch {
        return [];
      }
    };
    // tree_nodes records each call and note each line; `ttl` is AGENT_QUEUE_TREE_TTL_MIN
    const run = (opts: {
      file?: string;
      ageMin?: number;
      read: 'ok' | 'fail';
      ttl?: string;
      answer?: string;
    }) => {
      const f = join(home, 'tree-nodes.json');
      if (opts.file) {
        writeFileSync(f, opts.file);
        const t = new Date(Date.now() - (opts.ageMin ?? 0) * 60000);
        utimesSync(f, t, t);
      }
      const script = [
        'set -uo pipefail',
        `HOME_DIR="${home}"`,
        ...(opts.ttl ? [`AGENT_QUEUE_TREE_TTL_MIN=${opts.ttl}`] : []),
        `note() { print -r -- "$*" >> "${home}/notes"; }`,
        `tree_nodes() { print x >> "${home}/calls"; ${opts.read === 'ok' ? `print -r -- '${opts.answer ?? fresh}'` : 'return 1'}; }`,
        fn('tree_wide'),
        'tree_wide'
      ].join('\n');
      const res = spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
      return {
        status: res.status,
        out: res.stdout.trim(),
        calls: lines('calls').length
      };
    };

    it('reuses a file younger than the TTL without reading Linear', () => {
      expect(run({ file: cached, ageMin: 5, read: 'ok' })).toEqual({
        status: 0,
        out: cached,
        calls: 0
      });
    });

    it('reads again past the TTL, and stores the answer', () => {
      const r = run({ file: cached, ageMin: 30, read: 'ok' });
      expect(r).toEqual({ status: 0, out: fresh, calls: 1 });
      expect(readFileSync(join(home, 'tree-nodes.json'), 'utf8').trim()).toBe(
        fresh
      );
    });

    it('reads every time with a TTL of 0', () => {
      expect(run({ file: cached, ageMin: 0, read: 'ok', ttl: '0' }).calls).toBe(
        1
      );
    });

    it('falls back on an old file when the read fails, and fails without one', () => {
      expect(run({ file: cached, ageMin: 600, read: 'fail' })).toEqual({
        status: 0,
        out: cached,
        calls: 1
      });
    });

    it('fails when the read fails and there is no file', () => {
      expect(run({ read: 'fail' }).status).toBe(1);
    });

    it('warns once on a fresh read that left tickets out, naming the count', () => {
      expect(run({ read: 'ok', answer: truncated }).out).toBe(truncated);
      expect(lines('notes')).toEqual([
        'warn: tree: more than 2 tickets, the rest left out'
      ]);
    });

    it('stays quiet on a cached or fallback read of a truncated file', () => {
      expect(run({ file: truncated, ageMin: 5, read: 'ok' })).toEqual({
        status: 0,
        out: truncated,
        calls: 0
      });
      expect(run({ file: truncated, ageMin: 600, read: 'fail' })).toEqual({
        status: 0,
        out: truncated,
        calls: 1
      });
      expect(lines('notes')).toEqual([]);
    });

    it('stays quiet on a fresh read that took every ticket', () => {
      run({ read: 'ok' });
      expect(lines('notes')).toEqual([]);
    });
  });

  it('notifies after the --check path returns', () => {
    const check = SCRIPT.indexOf('print -r -- "queue-view: $queue_view"');
    expect(SCRIPT.indexOf('audit_notices "$queue_view"')).toBeGreaterThan(
      check
    );
  });

  describe('audit_notices', () => {
    let home: string;
    beforeEach(() => {
      home = mkdtempSync(join(tmpdir(), 'audit-notices-'));
    });
    afterEach(() => rmSync(home, { recursive: true, force: true }));

    const gap = (n: number) => ({
      id: `COD-${n}:label-on-closed`,
      ticket: `COD-${n}`,
      kind: 'label-on-closed',
      what: `COD-${n} is Done but still agent:ready`,
      fix: 'Remove the label'
    });

    // Runs the function with a notice that records its arguments; returns them and the seen file
    const run = (audit: unknown, seen?: Record<string, unknown>) => {
      if (seen)
        writeFileSync(join(home, 'audit-seen.json'), JSON.stringify(seen));
      const script = [
        'set -uo pipefail',
        `HOME_DIR="${home}"`,
        `notice() { print -r -- "$1|$3" >> "${home}/notices"; }`,
        fn('audit_notices'),
        `audit_notices '${JSON.stringify(audit === undefined ? {} : { audit })}'`
      ].join('\n');
      const res = spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
      expect(res.status).toBe(0);
      const read = (f: string) => {
        try {
          return readFileSync(join(home, f), 'utf8');
        } catch {
          return null;
        }
      };
      return {
        notices: (read('notices') ?? '').split('\n').filter(Boolean),
        seen: JSON.parse(read('audit-seen.json') ?? 'null') as Record<
          string,
          { first: string; told: boolean }
        > | null
      };
    };

    const ago = (seconds: number) =>
      new Date(Date.now() - seconds * 1000)
        .toISOString()
        .replace(/\.\d+Z$/, 'Z');
    const stood = (seconds: number, told = false) => ({
      first: ago(seconds),
      told
    });
    const A = 'COD-1:label-on-closed';
    const B = 'COD-2:label-on-closed';

    it('records a new gap without a notice', () => {
      const r = run([gap(1), gap(2)]);
      expect(r.notices).toEqual([]);
      expect(r.seen).toMatchObject({
        [A]: { told: false },
        [B]: { told: false }
      });
    });

    it('notifies a gap that has stood for 15 minutes, once', () => {
      const first = run([gap(1), gap(2)], { [A]: stood(901), [B]: stood(300) });
      expect(first.notices).toEqual([
        'action|Gap: COD-1 is Done but still agent:ready. Remove the label'
      ]);
      expect(first.seen?.[A]?.told).toBe(true);
      expect(first.seen?.[B]?.told).toBe(false);
      const again = run([gap(1), gap(2)]);
      // The notices file accumulates: still the one from the first run
      expect(again.notices).toEqual(first.notices);
    });

    it('records and tells nothing for a candidate gap', () => {
      const cand = { ...gap(3), id: 'COD-3:untouched', candidate: true };
      const r = run([cand, gap(1)], {
        'COD-3:untouched': stood(3600),
        [A]: stood(901)
      });
      expect(r.notices).toEqual([
        'action|Gap: COD-1 is Done but still agent:ready. Remove the label'
      ]);
      expect(Object.keys(r.seen ?? {})).toEqual([A]);
    });

    it('reads an old string value as told, keeping its first time', () => {
      const first = '2026-11-01T00:00:00Z';
      const r = run([gap(1)], { [A]: first });
      expect(r.notices).toEqual([]);
      expect(r.seen?.[A]).toEqual({ first, told: true });
    });

    it('forgets a gap that closed, so its return starts over', () => {
      const gone = run([gap(2)], {
        [A]: stood(3600, true),
        [B]: stood(3600, true)
      });
      expect(Object.keys(gone.seen ?? {})).toEqual([B]);
      const back = run([gap(1), gap(2)]);
      expect(back.notices).toEqual([]);
      expect(back.seen?.[A]?.told).toBe(false);
    });

    it('sends one summary for more than 3 due gaps and marks them all told', () => {
      const seen = Object.fromEntries(
        [1, 2, 3, 4, 5].map((n) => [`COD-${n}:label-on-closed`, stood(3600)])
      );
      const r = run([1, 2, 3, 4, 5].map(gap), seen);
      expect(r.notices).toEqual([
        'action|Agent queue: 5 new gaps, e.g. COD-1 is Done but still agent:ready. See cdwr agent status or the desk.'
      ]);
      expect(Object.values(r.seen ?? {}).every((v) => v.told)).toBe(true);
    });

    it('sends each of up to 3 due gaps on its own', () => {
      const seen = Object.fromEntries(
        [1, 2, 3].map((n) => [`COD-${n}:label-on-closed`, stood(3600)])
      );
      expect(run([1, 2, 3].map(gap), seen).notices).toHaveLength(3);
    });

    it('leaves the seen file alone for a view without an audit', () => {
      const seen = { [A]: stood(3600) };
      const r = run(undefined, seen);
      expect(r.notices).toEqual([]);
      expect(r.seen).toEqual(seen);
    });

    const dismissed = (n: number) => ({
      ...gap(n),
      dismissed: { at: ago(60), actor: 'mac', note: 'known' }
    });

    it('tells nothing for a dismissed gap that is due, and keeps it untold', () => {
      const r = run([dismissed(1), gap(2)], {
        [A]: stood(3600),
        [B]: stood(901)
      });
      expect(r.notices).toEqual([
        'action|Gap: COD-2 is Done but still agent:ready. Remove the label'
      ]);
      expect(r.seen?.[A]?.told).toBe(false);
    });

    it('tells a restored gap once it is no longer dismissed', () => {
      const first = ago(3600);
      const quiet = run([dismissed(1)], { [A]: { first, told: false } });
      expect(quiet.notices).toEqual([]);
      expect(quiet.seen?.[A]).toEqual({ first, told: false });
      const back = run([gap(1)], quiet.seen ?? {});
      expect(back.notices).toHaveLength(1);
      expect(back.seen?.[A]?.told).toBe(true);
    });

    it('turns a told gap untold while it is dismissed, so its restore tells it again', () => {
      const first = ago(3600);
      const quiet = run([dismissed(1)], { [A]: { first, told: true } });
      expect(quiet.notices).toEqual([]);
      expect(quiet.seen?.[A]).toEqual({ first, told: false });
      expect(run([gap(1)], quiet.seen ?? {}).notices).toHaveLength(1);
    });
  });

  describe('gap_dismissed', () => {
    requireTools('zsh', 'jq');
    let home: string;
    beforeEach(() => {
      home = mkdtempSync(join(tmpdir(), 'gap-dismissed-'));
    });
    afterEach(() => rmSync(home, { recursive: true, force: true }));

    const entry = (n: number) => ({
      id: `COD-${n}:label-on-closed`,
      ticket: `COD-${n}`,
      kind: 'label-on-closed'
    });
    const row = (n: number, note: string | null = null) => ({
      gap_id: `COD-${n}:label-on-closed`,
      at: '2026-12-08T10:00:00Z',
      actor: 'mac',
      note
    });
    const read = (name: string) =>
      existsSync(join(home, name))
        ? readFileSync(join(home, name), 'utf8')
        : null;

    // supabase_select_checked answers the rows or a failed read; supabase_delete records its arguments
    const run = (
      audit: unknown[],
      rows: unknown[] | 'fail' | 'not-rows',
      { host = 'container', checking = false } = {}
    ) => {
      const file = join(home, 'audit.json');
      writeFileSync(file, JSON.stringify(audit));
      const select =
        rows === 'fail'
          ? 'return 1'
          : rows === 'not-rows'
            ? `print -r -- '{"message":"nope"}'`
            : `print -r -- '${JSON.stringify(rows)}'`;
      const script = [
        'set -uo pipefail',
        `AGENT_QUEUE_HOST=${host}`,
        `supabase_select_checked() { print -r -- "$1 $2" >> "${home}/selects"; ${select}; }`,
        `supabase_delete() { print -r -- "$1 \${2%%&at=*}" >> "${home}/deletes"; print -r -- "\${2##*&}" >> "${home}/cutoff"; }`,
        fn('gap_dismissed'),
        `gap_dismissed "${file}" ${checking}`
      ].join('\n');
      const res = spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
      expect(res.status).toBe(0);
      return {
        audit: JSON.parse(read('audit.json') ?? 'null') as Record<
          string,
          unknown
        >[],
        selects: (read('selects') ?? '').split('\n').filter(Boolean),
        deletes: (read('deletes') ?? '').split('\n').filter(Boolean),
        cutoff: (read('cutoff') ?? '').trim()
      };
    };

    it('deletes only dismissals older than an hour', () => {
      const r = run([], [row(1)]);
      const at = /^at=lt\.(.+)$/.exec(r.cutoff)?.[1] ?? '';
      const age = Date.now() - Date.parse(at);
      expect(age).toBeGreaterThan(3540_000);
      expect(age).toBeLessThan(3660_000);
    });

    it.each([
      ['on a host other than the container', { host: 'launchd' }],
      ['under --check', { checking: true }]
    ] as const)('marks but deletes nothing %s', (_name, opts) => {
      const r = run([entry(1)], [row(1), row(2)], opts);
      expect(r.audit[0]).toHaveProperty('dismissed');
      expect(r.deletes).toEqual([]);
    });

    it('marks the entries whose gap is dismissed, with at, actor and note', () => {
      const r = run([entry(1), entry(2)], [row(1, 'known')]);
      expect(r.selects).toEqual(['gap_dismissals select=gap_id,at,actor,note']);
      expect(r.audit[0]).toEqual({
        ...entry(1),
        dismissed: { at: '2026-12-08T10:00:00Z', actor: 'mac', note: 'known' }
      });
      expect(r.audit[1]).toEqual(entry(2));
      expect(r.deletes).toEqual([]);
    });

    it('keeps a null note as null', () => {
      const r = run([entry(1)], [row(1)]);
      expect(r.audit[0]?.['dismissed']).toEqual({
        at: '2026-12-08T10:00:00Z',
        actor: 'mac',
        note: null
      });
    });

    it('deletes only the rows whose gap left the audit', () => {
      const r = run([entry(1)], [row(1), row(2), row(3)]);
      expect(r.audit[0]).toHaveProperty('dismissed');
      expect(r.deletes).toEqual([
        'gap_dismissals gap_id=in.(%22COD-2%3Alabel-on-closed%22,%22COD-3%3Alabel-on-closed%22)'
      ]);
    });

    it('deletes every row of an empty audit', () => {
      const r = run([], [row(1)]);
      expect(r.audit).toEqual([]);
      expect(r.deletes).toEqual([
        'gap_dismissals gap_id=in.(%22COD-1%3Alabel-on-closed%22)'
      ]);
    });

    it('does not delete when every row still has its gap', () => {
      const r = run([entry(1), entry(2)], [row(1), row(2)]);
      expect(r.deletes).toEqual([]);
    });

    it('does not delete with no rows, and leaves the audit as it was', () => {
      const r = run([entry(1)], []);
      expect(r.deletes).toEqual([]);
      expect(r.audit).toEqual([entry(1)]);
    });

    it.each([
      ['a failed read', 'fail'],
      ['an answer that is not rows', 'not-rows']
    ] as const)(
      'leaves the file alone and deletes nothing on %s',
      (_name, rows) => {
        const r = run([entry(1)], rows);
        expect(r.audit).toEqual([entry(1)]);
        expect(r.deletes).toEqual([]);
      }
    );
  });

  it('marks the dismissals between the audit and the tree', () => {
    const audit = SCRIPT.indexOf(
      'audit($now; $watch; $launch; $runnable; $wide[0])'
    );
    const marks = SCRIPT.indexOf('gap_dismissed "$ax.audit"');
    const tree = SCRIPT.indexOf(
      'tree($now; $watch; $gaps[0]; $order; $wide[0])'
    );
    expect(audit).toBeGreaterThan(-1);
    expect(marks).toBeGreaterThan(audit);
    expect(tree).toBeGreaterThan(marks);
    // A carried audit never reaches it: the call sits in the chain after the fresh audit
    expect(SCRIPT).toContain(
      '{ gap_dismissed "$ax.audit" $keep_dismissals; true; } &&'
    );
    // --check, a failed wider read and a cut-short one keep every dismissal
    expect(SCRIPT).toContain('keep_dismissals=$check');
    expect(SCRIPT).toMatch(
      /jq -e '\.truncated == true' >\/dev\/null 2>&1 <<<"\$wide" && keep_dismissals=true\n {4}else\n {6}keep_dismissals=true/
    );
  });
});

// Dropping an item (README, "Dropping an item"): the desk's drop commands and the `drop:` replies
describe('run.sh drop_pass', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  const AQ_DIR = fileURLToPath(
    new URL('../../../agent-queue', import.meta.url)
  );
  const APP = 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841';
  const PERSON = 'c467d1e2-0000-4000-8000-000000000001';
  const READY = 'c-ready';
  requireTools('zsh', 'jq');
  let home: string;

  const body = (...items: string[]) =>
    [
      '**Agent: PR ready**: https://github.com/codeware-sthlm/cdwr/pull/1',
      '',
      'Hand-off checklist:',
      ...items.map((i) => `- [ ] ${i}`)
    ].join('\n');
  const TWO = body('set the DNS', 'rotate key');
  const ONE = body('set the DNS');

  type Reply = { id: string; body: string; parent?: string; by?: string };
  const node = (
    text: string,
    over: Record<string, unknown> = {},
    replies: Reply[] = []
  ) => ({
    id: 'uuid-7',
    identifier: 'COD-7',
    state: { type: 'completed' },
    labels: { nodes: [{ id: 'l-review', name: 'agent:review' }] },
    comments: {
      nodes: [
        {
          id: READY,
          body: text,
          createdAt: '2026-11-20T10:00:00Z',
          user: { id: APP }
        },
        ...replies.map((r) => ({
          id: r.id,
          body: r.body,
          createdAt: '2026-11-21T10:00:00Z',
          user: { id: r.by ?? PERSON },
          parent: { id: r.parent ?? READY }
        }))
      ]
    },
    ...over
  });

  // Runs drop_pass over the nodes; `live` is the PR-ready comment's body as Linear answers a read
  const drop = (
    nodes: unknown[],
    opts: {
      rows?: Array<{ id: number; args: Record<string, unknown> }>;
      live?: string;
      handled?: string[];
      unread?: boolean;
      fail?: Array<'fail-update' | 'fail-reply'>;
    } = {}
  ) => {
    writeFileSync(
      join(home, 'rows.json'),
      JSON.stringify(
        (opts.rows ?? []).map((r) => ({
          id: r.id,
          at: new Date(Date.now() - 60_000)
            .toISOString()
            .replace('Z', '+00:00'),
          args: r.args,
          actor: 'mac'
        }))
      )
    );
    writeFileSync(
      join(home, 'read.json'),
      opts.unread
        ? '{}'
        : JSON.stringify({ data: { comment: { body: opts.live ?? TWO } } })
    );
    for (const f of ['fail-update', 'fail-reply'] as const) {
      rmSync(join(home, f), { force: true });
      if (opts.fail?.includes(f)) writeFileSync(join(home, f), '');
    }
    rmSync(join(home, 'calls'), { force: true });
    if (opts.handled) {
      writeFileSync(join(home, 'drop-replies'), opts.handled.join('\n') + '\n');
    }
    const script = [
      `HOME_DIR="${home}"; DESK_STALE_SECS=7200; DROP_HANDLED="${home}/drop-replies"; DROP_ANSWERS="${home}/drop-answers"`,
      'COMMENT_READ=READ; COMMENT_UPDATE=UPDATE; UNLABEL=UNLABEL; DROP_REPLY=REPLY',
      'telemetry_on() { return 0; }',
      'telemetry_host() { print nuc; }',
      `supabase_select() { cat "${home}/rows.json"; }`,
      'supabase_patch() {',
      '  local id="${2#id=eq.}"; id="${id%%&*}"',
      `  print -r -- "$1|$2|$3" >> "${home}/patches"`,
      '  print -r -- "[{\\"id\\":$id}]"',
      '}',
      `supabase_upsert() { print -r -- "$1|$2|$3|$4" >> "${home}/upserts"; }`,
      `note() { print -r -- "$*" >> "${home}/notes"; }`,
      `record() { print -r -- "$*" >> "${home}/records"; }`,
      `watch() { jq -L "${AQ_DIR}" "$@"; }`,
      'watch_err() { :; }',
      'linear() {',
      '  case "$1" in',
      `    READ) cat "${home}/read.json" ;;`,
      `    UPDATE) print -r -- "update $2" >> "${home}/calls"; [[ -e "${home}/fail-update" ]] && print '{}' || print -r -- '{"data":{"commentUpdate":{"success":true}}}' ;;`,
      `    UNLABEL) print -r -- "unlabel $2" >> "${home}/calls"; print -r -- '{"data":{"issueUpdate":{"success":true}}}' ;;`,
      `    REPLY) print -r -- "reply $2" >> "${home}/calls"; [[ -e "${home}/fail-reply" ]] && print '{}' || print -r -- '{"data":{"commentCreate":{"success":true}}}' ;;`,
      '  esac',
      '}',
      'area_drop() { print -r -- "$*" >> "${HOME_DIR}/area-drops"; }',
      fn('drop_answer'),
      fn('drop_edit'),
      fn('drop_write'),
      fn('drop_pass'),
      `drop_pass '${JSON.stringify(nodes).replace(/'/g, "'\\''")}'`
    ].join('\n');
    const result = spawnSync('zsh', ['-c', script], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '', HOME: home }
    });
    const lines = (name: string) =>
      existsSync(join(home, name))
        ? readFileSync(join(home, name), 'utf8').trim().split('\n')
        : [];
    const calls = lines('calls').map((l) => {
      const at = l.indexOf(' ');
      return {
        kind: l.slice(0, at),
        vars: JSON.parse(l.slice(at + 1)) as Record<string, unknown>
      };
    });
    return {
      stderr: result.stderr,
      calls,
      updates: calls.filter((c) => c.kind === 'update').map((c) => c.vars),
      patches: lines('patches').map((l) => {
        const [table, query, ...b] = l.split('|');
        return {
          table,
          query,
          body: JSON.parse(b.join('|')) as Record<string, unknown>
        };
      }),
      upserts: lines('upserts').map(
        (l) =>
          JSON.parse(l.split('|').slice(2, -1).join('|')) as Record<
            string,
            unknown
          >
      ),
      notes: lines('notes'),
      handled: lines('drop-replies'),
      answers: lines('drop-answers')
    };
  };
  const struck = (text: string, item: string, reason: string) =>
    text.replace(
      `- [ ] ${item}`,
      `- [ ] ~~${item}~~ dropped${reason ? `: ${reason}` : ''}`
    );
  const row = (item: string, ticket = 'COD-7', note = '') => ({
    id: 5,
    args: { ticket, item, note }
  });

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'drop-pass-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('is found in run.sh', () => {
    for (const name of ['drop_edit', 'drop_write', 'drop_pass']) {
      expect(fn(name)).toContain(`${name}()`);
    }
  });

  describe('a desk drop', () => {
    it('edits the comment, acks it applied and writes an activity row', () => {
      const r = drop([node(TWO)], {
        rows: [row('set the DNS', 'COD-7', 'not needed')]
      });
      expect(r.updates).toEqual([
        { id: READY, body: struck(TWO, 'set the DNS', 'not needed') }
      ]);
      expect(r.patches).toHaveLength(1);
      expect(r.patches[0]).toMatchObject({
        table: 'desk_commands',
        query: 'id=eq.5&status=eq.pending',
        body: { status: 'applied', note: null }
      });
      expect(r.upserts).toHaveLength(1);
      expect(r.upserts[0]).toMatchObject({
        event_id: 'desk:5',
        ticket: 'COD-7',
        actor: 'human',
        host: 'nuc',
        change: 'dropped "set the DNS" on COD-7 from the desk (mac)'
      });
    });

    it.each([
      [
        'the ticket is not Done',
        node(TWO, { state: { type: 'started' } }),
        'the ticket is not Done'
      ],
      [
        'the ticket is not watched',
        node(TWO, { identifier: 'COD-8' }),
        'COD-7 is not watched'
      ],
      [
        'it has no PR-ready comment',
        node(TWO, { comments: { nodes: [] } }),
        'no PR-ready comment'
      ]
    ])('is refused when %s', (_name, n, why) => {
      const r = drop([n], { rows: [row('set the DNS')] });
      expect(r.updates).toEqual([]);
      expect(r.patches[0]?.body).toMatchObject({
        status: 'refused',
        note: why
      });
      expect(r.upserts[0]?.['change']).toBe(
        `drop refused from the desk (mac): ${why}`
      );
    });

    it('is refused when the text no longer matches', () => {
      const r = drop([node(TWO)], {
        rows: [row('set the DNS')],
        live: body('rotate key')
      });
      expect(r.updates).toEqual([]);
      expect(r.patches[0]?.body).toMatchObject({
        status: 'refused',
        note: 'no open item reads that any more'
      });
    });

    it('goes back to pending when Linear does not take the edit', () => {
      const r = drop([node(TWO)], {
        rows: [row('set the DNS')],
        fail: ['fail-update']
      });
      expect(r.patches.map((p) => p.body)).toEqual([
        expect.objectContaining({ status: 'applied' }),
        { status: 'pending', applied_at: null, note: null }
      ]);
      expect(r.upserts).toEqual([]);
    });

    it('stays pending, unacked, when the comment was not read', () => {
      const r = drop([node(TWO)], { rows: [row('set the DNS')], unread: true });
      expect(r.patches).toEqual([]);
      expect(r.upserts).toEqual([]);
    });

    it('takes agent:review out when nothing is left', () => {
      const r = drop([node(ONE)], { rows: [row('set the DNS')], live: ONE });
      expect(r.calls.map((c) => c.kind)).toEqual(['update', 'unlabel']);
      expect(r.calls[1]?.vars).toEqual({ id: 'uuid-7', remove: ['l-review'] });
    });

    it('keeps agent:review while an item is left', () => {
      const r = drop([node(TWO)], { rows: [row('set the DNS')] });
      expect(r.calls.map((c) => c.kind)).toEqual(['update']);
    });
  });

  describe('a drop: reply', () => {
    const reply = (text: string, over: Partial<Reply> = {}): Reply => ({
      id: 'r1',
      body: text,
      ...over
    });

    it('edits the comment, remembers the reply and answers in the thread', () => {
      const r = drop([node(TWO, {}, [reply('drop: 1\nnot needed')])]);
      expect(r.updates).toEqual([
        { id: READY, body: struck(TWO, 'set the DNS', 'not needed') }
      ]);
      expect(r.handled).toEqual(['r1']);
      const answer = r.calls.find((c) => c.kind === 'reply');
      expect(answer?.vars).toMatchObject({ id: 'uuid-7', parent: READY });
      expect(String(answer?.vars['body'])).toMatch(/^\*\*Agent: dropped\*\* /);
    });

    it('answers a reply that matches nothing and edits nothing', () => {
      const r = drop([node(TWO, {}, [reply('drop: 9')])]);
      expect(r.updates).toEqual([]);
      expect(r.handled).toEqual(['r1']);
      const answer = r.calls.find((c) => c.kind === 'reply');
      expect(answer?.vars).toMatchObject({ parent: READY });
      expect(String(answer?.vars['body'])).toMatch(
        /^\*\*Agent: not dropped\*\* /
      );
    });

    it('keeps an answer Linear refused and posts it on the next run', () => {
      const n = node(TWO, {}, [reply('drop: 1')]);
      const first = drop([n], { fail: ['fail-reply'] });
      expect(first.updates).toHaveLength(1);
      expect(first.handled).toEqual(['r1']);
      expect(first.answers).toHaveLength(1);
      const next = drop([n]);
      expect(next.calls.map((c) => c.kind)).toEqual(['reply']);
      expect(String(next.calls[0]?.vars['body'])).toMatch(
        /^\*\*Agent: dropped\*\* /
      );
      expect(next.answers).toEqual([]);
    });

    it('skips an id already in the file', () => {
      const r = drop([node(TWO, {}, [reply('drop: 1')])], { handled: ['r1'] });
      expect(r.calls).toEqual([]);
    });

    it('ignores a reply on a ticket that is not Done', () => {
      const r = drop([
        node(TWO, { state: { type: 'started' } }, [reply('drop: 1')])
      ]);
      expect(r.calls).toEqual([]);
      expect(r.handled).toEqual([]);
    });
  });
});

// Desk commands are read and applied before the pause is, so a resume lifts it in the same tick
describe('run.sh apply_commands', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;

  type Row = {
    id: number;
    kind: string;
    value?: unknown;
    ageMs?: number;
    at?: string;
    args?: Record<string, unknown>;
  };
  type Opts = {
    check?: boolean;
    telemetry?: boolean;
    lost?: number[];
    paused?: boolean;
    files?: Record<string, string>;
    // Shell lines defining desk_pr_check and desk_pr_act, the GitHub side
    stubs?: string[];
    env?: Record<string, string>;
  };

  // PostgREST form: 2026-11-02T10:59:03.621+00:00
  const stamp = (ageMs: number) =>
    new Date(Date.now() - ageMs).toISOString().replace('Z', '+00:00');

  // Runs apply_commands over the rows; every stub records what it was called with
  const apply = (rows: Row[], opts: Opts = {}) => {
    const json = rows.map((r) => ({
      id: r.id,
      at: r.at ?? stamp(r.ageMs ?? 60_000),
      kind: r.kind,
      args: r.args ?? (r.value === undefined ? {} : { value: r.value }),
      actor: 'mac'
    }));
    writeFileSync(join(home, 'rows.json'), JSON.stringify(json));
    writeFileSync(join(home, 'lost'), (opts.lost ?? []).join(' '));
    if (opts.paused) writeFileSync(join(home, 'paused'), '');
    for (const [name, content] of Object.entries(opts.files ?? {})) {
      writeFileSync(join(home, name), content);
    }
    const t = (name: string) => join(home, `t-${name}`);
    for (const name of ['select', 'patch', 'upsert', 'note', 'say']) {
      rmSync(t(name), { force: true });
    }
    const script = [
      `HOME_DIR="${home}"; check=${opts.check ?? false}; DESK_STALE_SECS=7200`,
      `telemetry_on() { ${opts.telemetry === false ? 'return 1' : 'return 0'}; }`,
      'telemetry_host() { print nuc; }',
      `supabase_select() { print -r -- "$*" >> "${t('select')}"; cat "${home}/rows.json"; }`,
      'supabase_patch() {',
      '  local id="${2#id=eq.}"; id="${id%%&*}"',
      `  print -r -- "$1|$2|$3" >> "${t('patch')}"`,
      `  if [[ " $(<"${home}/lost") " == *" $id "* ]]; then print -r -- '[]'; else print -r -- "[{\\"id\\":$id}]"; fi`,
      '}',
      `supabase_upsert() { print -r -- "$1|$2|$3|$4" >> "${t('upsert')}"; }`,
      `note() { print -r -- "$*" >> "${t('note')}"; }`,
      `say() { print -r -- "$*" >> "${t('say')}"; }`,
      ...(opts.stubs ?? []),
      fn('run_lock_live'),
      fn('apply_commands'),
      'apply_commands'
    ].join('\n');
    const result = spawnSync('zsh', ['-c', script], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '', HOME: home, ...opts.env }
    });
    const lines = (name: string) =>
      existsSync(t(name))
        ? readFileSync(t(name), 'utf8').trim().split('\n')
        : [];
    return {
      stderr: result.stderr,
      selects: lines('select'),
      patches: lines('patch').map((l) => {
        const [table, query, ...body] = l.split('|');
        return {
          table,
          query,
          body: JSON.parse(body.join('|')) as Record<string, unknown>
        };
      }),
      upserts: lines('upsert').map((l) => {
        const [table, key, body, mode] = l.split('|');
        return {
          table,
          key,
          mode,
          body: JSON.parse(body as string) as Record<string, unknown>
        };
      }),
      notes: lines('note'),
      says: lines('say')
    };
  };

  const file = (name: string) =>
    existsSync(join(home, name))
      ? readFileSync(join(home, name), 'utf8').trim()
      : null;
  const changes = (r: ReturnType<typeof apply>) =>
    r.upserts.map((u) => u.body['change']);
  const statuses = (r: ReturnType<typeof apply>) =>
    r.patches.map((p) => [p.body['status'], p.body['note']]);

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'apply-commands-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('is found in run.sh', () => {
    expect(fn('apply_commands')).toContain('apply_commands()');
  });

  it('applies the commands before the pause is read', () => {
    const env = SCRIPT.indexOf('telemetry_env_search "$REPO"');
    const call = SCRIPT.indexOf('\n$platform || apply_commands\n');
    expect(env).toBeGreaterThan(0);
    expect(env).toBeLessThan(call);
    expect(call).toBeLessThan(SCRIPT.indexOf('paused=false'));
  });

  it('reads this host pending commands in id order', () => {
    const r = apply([]);
    expect(r.selects).toEqual([
      'desk_commands host=eq.nuc&status=eq.pending&kind=not.in.(abandon,drop)&order=id.asc&select=id,at,kind,args,actor'
    ]);
    expect(r.patches).toEqual([]);
  });

  it('pauses then resumes: no pause file, both acked', () => {
    const r = apply([
      { id: 1, kind: 'pause' },
      { id: 2, kind: 'resume' }
    ]);
    expect(file('paused')).toBeNull();
    expect(r.patches.map((p) => [p.table, p.query])).toEqual([
      ['desk_commands', 'id=eq.1&status=eq.pending'],
      ['desk_commands', 'id=eq.2&status=eq.pending']
    ]);
    expect(statuses(r)).toEqual([
      ['applied', null],
      ['applied', null]
    ]);
    expect(r.upserts.map((u) => [u.table, u.key, u.mode])).toEqual([
      ['activity', 'event_id', 'merge'],
      ['activity', 'event_id', 'merge']
    ]);
    expect(r.upserts.map((u) => u.body['event_id'])).toEqual([
      'desk:1',
      'desk:2'
    ]);
    expect(changes(r)).toEqual([
      'paused from the desk (mac)',
      'resumed from the desk (mac)'
    ]);
    for (const u of r.upserts) {
      expect(u.body).toMatchObject({
        actor: 'human',
        host: 'nuc',
        ticket: null
      });
    }
  });

  it('resumes then pauses: the pause file stays', () => {
    const r = apply([
      { id: 1, kind: 'resume' },
      { id: 2, kind: 'pause' }
    ]);
    expect(file('paused')).not.toBeNull();
    expect(statuses(r)).toEqual([
      ['applied', 'not paused'],
      ['applied', null]
    ]);
  });

  it('notes a pause when already paused', () => {
    const r = apply([{ id: 1, kind: 'pause' }], { paused: true });
    expect(statuses(r)).toEqual([['applied', 'already paused']]);
  });

  it('refuses a run while paused', () => {
    const r = apply([{ id: 1, kind: 'run' }], { paused: true });
    expect(statuses(r)).toEqual([['refused', 'paused']]);
    expect(changes(r)).toEqual(['run refused from the desk (mac): paused']);
  });

  it('applies a run when not paused', () => {
    const r = apply([{ id: 1, kind: 'run' }]);
    expect(statuses(r)).toEqual([['applied', 'this run']]);
    expect(changes(r)).toEqual(['run requested from the desk (mac)']);
  });

  it('requests a review with a file for the next idle tick', () => {
    const r = apply([{ id: 1, kind: 'review' }]);
    expect(statuses(r)).toEqual([['applied', null]]);
    expect(changes(r)).toEqual(['review requested from the desk (mac)']);
    expect(file('review-requested')).toBe('');
  });

  it('accepts a review when the last one ran over an hour ago', () => {
    const ranAt = String(Math.floor(Date.now() / 1000) - 2 * 3600);
    const r = apply([{ id: 1, kind: 'review' }], {
      files: { 'review-ran-at': `${ranAt}\n` }
    });
    expect(statuses(r)).toEqual([['applied', null]]);
    expect(file('review-requested')).toBe('');
  });

  it('refuses a review within an hour of the last', () => {
    const ranAt = Math.floor(Date.now() / 1000) - 1800;
    const r = apply([{ id: 1, kind: 'review' }], {
      files: { 'review-ran-at': `${ranAt}\n` }
    });
    expect(statuses(r)).toEqual([
      ['refused', expect.stringMatching(/^a review ran at \d\d:\d\d$/)]
    ]);
    expect(changes(r)[0]).toMatch(
      /^review refused from the desk \(mac\): a review ran at \d\d:\d\d$/
    );
    expect(file('review-requested')).toBeNull();
  });

  it('notes a review that is already requested', () => {
    const r = apply([{ id: 1, kind: 'review' }], {
      files: { 'review-requested': '' }
    });
    expect(statuses(r)).toEqual([['applied', 'already requested']]);
  });

  it('sets the limit from 1 to 20 and refuses the rest', () => {
    const ok = apply([{ id: 1, kind: 'limit', value: 3 }]);
    expect(file('limit')).toBe('3');
    expect(changes(ok)).toEqual(['PR limit set to 3 from the desk (mac)']);
    for (const value of [0, 21, 2.5]) {
      const r = apply([{ id: 1, kind: 'limit', value }]);
      expect(statuses(r)).toEqual([['refused', 'bad value']]);
      expect(file('limit')).toBe('3');
      expect(changes(r)).toEqual([
        'limit refused from the desk (mac): bad value'
      ]);
    }
  });

  it('sets the notify level and a mute, and clears the mute', () => {
    const lvl = apply([
      { id: 1, kind: 'notify', args: { level: 'action', muteUntil: null } }
    ]);
    expect(file('notify-level')).toBe('action');
    expect(file('notify-mute-until')).toBeNull();
    expect(changes(lvl)).toEqual([
      'notify dial set to action from the desk (mac)'
    ]);

    const mute = apply([
      {
        id: 1,
        kind: 'notify',
        args: { level: 'all', muteUntil: '2999-01-01T10:00:00.000Z' }
      }
    ]);
    expect(file('notify-level')).toBe('all');
    expect(file('notify-mute-until')).toBe('2999-01-01T10:00:00.000Z');
    expect(changes(mute)).toEqual([
      'notify dial set to all, muted until 2999-01-01T10:00:00.000Z from the desk (mac)'
    ]);

    apply([{ id: 1, kind: 'notify', args: { level: 'all', muteUntil: null } }]);
    expect(file('notify-mute-until')).toBeNull();
    expect(file('notify-level')).toBe('all');
  });

  it('refuses a bad notify level or time and writes nothing', () => {
    for (const args of [
      { level: 'loud', muteUntil: null },
      { level: 'all', muteUntil: 'tomorrow' },
      { level: 'all', muteUntil: '2999-01-01T10:00:00+02:00' }
    ]) {
      const r = apply([{ id: 1, kind: 'notify', args }]);
      expect(statuses(r)).toEqual([['refused', 'bad value']]);
      expect(file('notify-level')).toBeNull();
      expect(file('notify-mute-until')).toBeNull();
      expect(changes(r)).toEqual([
        'notify refused from the desk (mac): bad value'
      ]);
    }
  });

  it('sets the implement cap up to 500 and refuses the rest', () => {
    const zero = apply([{ id: 1, kind: 'cap', value: 0 }]);
    expect(file('implement-cap')).toBe('0');
    expect(statuses(zero)).toEqual([['applied', null]]);

    const frac = apply([{ id: 1, kind: 'cap', value: 25.5 }]);
    expect(file('implement-cap')).toBe('25.5');
    expect(changes(frac)).toEqual([
      'implement cap set to $25.5 from the desk (mac)'
    ]);

    const big = apply([{ id: 1, kind: 'cap', value: 501 }]);
    expect(statuses(big)).toEqual([['refused', 'bad value']]);
    expect(file('implement-cap')).toBe('25.5');
  });

  it('refuses a command 3 hours old and applies nothing', () => {
    const r = apply([{ id: 1, kind: 'pause', ageMs: 3 * 3600_000 }]);
    expect(statuses(r)).toEqual([['refused', 'expired']]);
    expect(file('paused')).toBeNull();
    expect(changes(r)).toEqual(['pause refused from the desk (mac): expired']);
  });

  it('reads an unparsable time as expired', () => {
    const r = apply([{ id: 1, kind: 'pause', at: 'yesterday-ish' }]);
    expect(statuses(r)).toEqual([['refused', 'expired']]);
    expect(file('paused')).toBeNull();
  });

  it('refuses a run while another run holds the lock', () => {
    mkdirSync(join(home, 'lock'));
    const r = apply([{ id: 1, kind: 'run' }]);
    expect(statuses(r)).toEqual([['refused', 'a run is in progress']]);
  });

  it('applies nothing and writes no activity row when the ack was lost', () => {
    const r = apply(
      [
        { id: 1, kind: 'pause' },
        { id: 2, kind: 'limit', value: 7 }
      ],
      { lost: [1] }
    );
    expect(file('paused')).toBeNull();
    expect(r.upserts.map((u) => u.body['event_id'])).toEqual(['desk:2']);
    expect(r.notes.join('\n')).toContain('desk command 1 (pause): not acked');
    expect(file('limit')).toBe('7');
  });

  it('only counts under --check', () => {
    const r = apply(
      [
        { id: 1, kind: 'pause' },
        { id: 2, kind: 'cap', value: 5 }
      ],
      { check: true }
    );
    expect(r.says).toEqual(['commands: 2 pending']);
    expect(r.patches).toEqual([]);
    expect(r.upserts).toEqual([]);
    expect(file('paused')).toBeNull();
    expect(file('implement-cap')).toBeNull();
  });

  it('reads nothing without telemetry', () => {
    const r = apply([{ id: 1, kind: 'pause' }], { telemetry: false });
    expect(r.selects).toEqual([]);
    expect(r.patches).toEqual([]);
    expect(file('paused')).toBeNull();
  });

  describe('copilot and merge', () => {
    // The stubs record their arguments, so the order of check, ack and write shows
    const stubs = (check: string, act: string) => [
      `desk_pr_check() { print -r -- "check $*" >> "${join(home, 't-note')}"; print -r -- "${check}"; }`,
      `desk_pr_act() { print -r -- "act $*" >> "${join(home, 't-note')}"; ${act}; }`
    ];
    const pr = { ticket: 'COD-7', pr: 42 };

    it('checks, acks, then writes, with the ticket on the activity row', () => {
      const r = apply(
        [
          { id: 1, kind: 'merge', args: pr },
          { id: 2, kind: 'copilot', args: pr }
        ],
        { stubs: stubs('ok PR_node abc123', 'return 0') }
      );
      expect(statuses(r)).toEqual([
        ['applied', null],
        ['applied', null]
      ]);
      expect(r.notes.filter((n) => /^(check|act) /.test(n))).toEqual([
        'check merge COD-7 42',
        'act merge 42 PR_node abc123',
        'check copilot COD-7 42',
        'act copilot 42 PR_node abc123'
      ]);
      expect(changes(r)).toEqual([
        'PR 42 added to the merge queue from the desk (mac)',
        'Copilot review requested on PR 42 from the desk (mac)'
      ]);
      expect(r.upserts.map((u) => u.body['ticket'])).toEqual([
        'COD-7',
        'COD-7'
      ]);
    });

    it('refuses with the check reason and writes nothing', () => {
      const r = apply([{ id: 1, kind: 'merge', args: pr }], {
        stubs: stubs('checks pending', 'return 0')
      });
      expect(statuses(r)).toEqual([['refused', 'checks pending']]);
      expect(r.notes.some((n) => n.startsWith('act '))).toBe(false);
      expect(changes(r)).toEqual([
        'merge refused from the desk (mac): checks pending'
      ]);
    });

    it('turns an acked row refused when the GitHub write fails', () => {
      const r = apply([{ id: 1, kind: 'copilot', args: pr }], {
        stubs: stubs(
          'ok PR_node abc123',
          'print -r -- "GitHub did not add Copilot as a reviewer"; return 1'
        )
      });
      expect(r.patches.map((p) => [p.query, p.body['status']])).toEqual([
        ['id=eq.1&status=eq.pending', 'applied'],
        ['id=eq.1', 'refused']
      ]);
      expect(r.patches[1]?.body['note']).toBe(
        'GitHub did not add Copilot as a reviewer'
      );
      expect(changes(r)).toEqual([
        'copilot refused from the desk (mac): GitHub did not add Copilot as a reviewer'
      ]);
    });

    it('writes nothing when the ack was lost', () => {
      const r = apply([{ id: 1, kind: 'merge', args: pr }], {
        lost: [1],
        stubs: stubs('ok PR_node abc123', 'return 0')
      });
      expect(r.notes.some((n) => n.startsWith('act '))).toBe(false);
      expect(r.upserts).toEqual([]);
    });

    it('keeps a limit value after the empty ticket and pr', () => {
      const r = apply([{ id: 1, kind: 'limit', value: 9 }]);
      expect(file('limit')).toBe('9');
      expect(r.upserts.map((u) => u.body['ticket'])).toEqual([null]);
    });
  });

  describe('restart and gate', () => {
    const AQ = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
    const TOKEN = 'Zk3pQ9xLm2Vb7Nc4Rt8Wy6Hd';
    const CALL = 'tools/cdwr/bin/cdwr.mjs';
    const restart = { tenant: 'acme', app: 'cdwr-cms-acme', sha: 'abc1234' };
    const close = { tenant: 'acme', action: 'close' };
    const restartDry = {
      ok: true,
      command: 'fly restart',
      dryRun: true,
      plan: {
        steps: [],
        json: {
          app: 'cdwr-cms-acme',
          environment: 'production',
          machines: [{ id: 'm1', state: 'started', sha: 'abc1234def5678' }]
        }
      }
    };
    const gateDry = (onFly: string, inInfisical: boolean) => ({
      ok: true,
      command: 'tenant gate',
      dryRun: true,
      plan: {
        steps: [],
        json: {
          tenant: 'acme',
          environment: 'production',
          apps: [{ app: 'cms', flyApp: 'cdwr-cms-acme', inInfisical, onFly }]
        }
      }
    });

    // The real check, act and argv, with a stub node standing in for cdwr
    const setup = (
      dry: unknown,
      real: unknown = { ok: true },
      rc = 0,
      creds = true
    ) => {
      const bin = join(home, 'bin');
      mkdirSync(bin, { recursive: true });
      writeFileSync(
        join(bin, 'node'),
        [
          '#!/bin/sh',
          `echo "$*" >> "${home}/node.calls"`,
          'case "$*" in',
          `  *--dry-run*) env > "${home}/node.dry.env"; cat "${home}/dry.json" ;;`,
          '  *)',
          `    if [ -f "${home}/t-patch" ]; then echo after-ack >> "${home}/node.order"; else echo before-ack >> "${home}/node.order"; fi`,
          `    env > "${home}/node.env"; cat "${home}/real.json"; exit ${rc} ;;`,
          'esac'
        ].join('\n')
      );
      chmodSync(join(bin, 'node'), 0o755);
      writeFileSync(join(home, 'dry.json'), JSON.stringify(dry));
      writeFileSync(join(home, 'real.json'), JSON.stringify(real));
      return {
        env: { PATH: `${bin}:${process.env['PATH'] ?? ''}` },
        stubs: [
          `LOGS="${home}"; WATCH_DIR="${AQ}"; REPO="${home}"`,
          ...(creds
            ? [
                // plain shell variables, as unexported_env leaves them
                'typeset +x DESK_FLY_TOKEN=fly-desk DESK_INFISICAL_CLIENT_ID=inf-id DESK_INFISICAL_CLIENT_SECRET=inf-secret DESK_INFISICAL_PROJECT_ID=inf-proj'
              ]
            : []),
          ...[
            'desk_platform_on',
            'desk_cdwr',
            'desk_platform_argv',
            'desk_platform_check',
            'desk_platform_act',
            'watch',
            'watch_err'
          ].map(fn)
        ]
      };
    };
    const calls = () => (file('node.calls') ?? '').split('\n').filter(Boolean);
    const everything = (r: ReturnType<typeof apply>) =>
      JSON.stringify([r.patches, r.upserts, r.notes, r.says, r.stderr]);

    it('refuses without the write credentials', () => {
      const r = apply(
        [{ id: 1, kind: 'restart', args: restart }],
        setup(restartDry, undefined, 0, false)
      );
      expect(statuses(r)).toEqual([['refused', 'no write credentials on nuc']]);
      expect(calls()).toEqual([]);
    });

    it('dry runs, acks, then restarts with the desk credentials alone', () => {
      const r = apply(
        [{ id: 1, kind: 'restart', args: restart }],
        setup(restartDry)
      );
      expect(statuses(r)).toEqual([['applied', null]]);
      expect(calls()).toEqual([
        `${CALL} fly restart cdwr-cms-acme --dry-run --yes --json`,
        `${CALL} fly restart cdwr-cms-acme --yes --json`
      ]);
      expect(file('node.order')).toBe('after-ack');
      expect(changes(r)).toEqual([
        'restarted cdwr-cms-acme from the desk (mac)'
      ]);
      for (const name of ['node.dry.env', 'node.env']) {
        const env = file(name) ?? '';
        expect(env).toMatch(/^FLY_API_TOKEN=fly-desk$/m);
        expect(env).toMatch(/^FLY_ACCESS_TOKEN=fly-desk$/m);
        expect(env).toMatch(/^INFISICAL_CLIENT_ID=inf-id$/m);
        expect(env).toMatch(/^INFISICAL_CLIENT_SECRET=inf-secret$/m);
        expect(env).toMatch(/^INFISICAL_PROJECT_ID=inf-proj$/m);
        expect(env).toMatch(/^INFISICAL_SERVICE_TOKEN=$/m);
        expect(env).not.toContain('DESK_');
      }
    });

    it("dry runs, acks, then rolls back a tenant's headless app", () => {
      const app = 'cdwr-headless-acme';
      const image = 'registry.fly.io/cdwr-headless-acme';
      const r = apply(
        [{ id: 1, kind: 'rollback', args: { ...restart, app } }],
        setup({
          ...restartDry,
          command: 'fly rollback',
          plan: {
            steps: [],
            json: {
              ...restartDry.plan.json,
              app,
              current: { version: 3, image: `${image}:deployment-2` },
              previous: { version: 2, image: `${image}:deployment-1` },
              rolledBack: false
            }
          }
        })
      );
      expect(statuses(r)).toEqual([['applied', null]]);
      expect(calls()).toEqual([
        `${CALL} fly rollback ${app} --dry-run --yes --json`,
        `${CALL} fly rollback ${app} --yes --json`
      ]);
      expect(file('node.order')).toBe('after-ack');
      expect(changes(r)).toEqual([`rolled back ${app} from the desk (mac)`]);
    });

    it("refuses a rollback of an app that isn't the tenant's", () => {
      const r = apply(
        [
          {
            id: 1,
            kind: 'rollback',
            args: { ...restart, app: 'cdwr-cms-other' }
          }
        ],
        setup(restartDry)
      );
      expect(statuses(r)).toEqual([['refused', 'bad args']]);
      expect(calls()).toEqual([]);
    });

    it('closes a site with a generated password', () => {
      const r = apply(
        [{ id: 1, kind: 'gate', args: close }],
        setup(gateDry('missing', false))
      );
      expect(statuses(r)).toEqual([['applied', null]]);
      expect(calls()).toEqual([
        `${CALL} tenant gate close --env production --tenant acme --generate --dry-run --yes --json`,
        `${CALL} tenant gate close --env production --tenant acme --generate --yes --json`
      ]);
      expect(changes(r)).toEqual(['site closed for acme from the desk (mac)']);
    });

    it('opens a site without generating anything', () => {
      const r = apply(
        [{ id: 1, kind: 'gate', args: { tenant: 'acme', action: 'open' } }],
        setup(gateDry('set', true))
      );
      expect(statuses(r)).toEqual([['applied', null]]);
      expect(calls()[1]).toBe(
        `${CALL} tenant gate open --env production --tenant acme --yes --json`
      );
      expect(changes(r)).toEqual(['site opened for acme from the desk (mac)']);
    });

    it('refuses on the verdict and never runs the real command', () => {
      const r = apply(
        [{ id: 1, kind: 'gate', args: close }],
        setup(gateDry('set', true))
      );
      expect(statuses(r)).toEqual([['refused', 'already closed']]);
      expect(calls()).toHaveLength(1);
      expect(calls()[0]).toContain('--dry-run');
      expect(changes(r)).toEqual([
        'gate refused from the desk (mac): already closed'
      ]);
    });

    it('refuses a restart whose sha has moved on', () => {
      const r = apply(
        [{ id: 1, kind: 'restart', args: { ...restart, sha: '1111111' } }],
        setup(restartDry)
      );
      expect(statuses(r)).toEqual([
        ['refused', 'cdwr-cms-acme runs abc1234 now, not 1111111']
      ]);
      expect(calls()).toHaveLength(1);
    });

    it('refuses args that would not make a command line', () => {
      const r = apply(
        [
          {
            id: 1,
            kind: 'restart',
            args: { ...restart, app: 'cdwr-cms-acme; rm -rf /' }
          }
        ],
        setup(restartDry)
      );
      expect(statuses(r)).toEqual([['refused', 'bad args']]);
      expect(calls()).toEqual([]);
    });

    it('turns an acked row refused when the command fails', () => {
      const r = apply(
        [{ id: 1, kind: 'restart', args: restart }],
        setup(restartDry, { ok: false, error: { message: 'fly is down' } }, 1)
      );
      expect(r.patches.map((p) => [p.query, p.body['status']])).toEqual([
        ['id=eq.1&status=eq.pending', 'applied'],
        ['id=eq.1', 'refused']
      ]);
      expect(r.patches[1]?.body['note']).toBe('fly is down');
      expect(changes(r)).toEqual([
        'restart refused from the desk (mac): fly is down'
      ]);
    });

    it('keeps the generated password out of a failed close', () => {
      const r = apply(
        [{ id: 1, kind: 'gate', args: close }],
        setup(
          gateDry('missing', false),
          {
            ok: false,
            error: {
              message: `could not set SITE_GATE_PASSWORD=Abc${TOKEN} on cdwr-cms-acme`
            },
            password: TOKEN
          },
          1
        )
      );
      expect(r.patches[1]?.body['status']).toBe('refused');
      expect(String(r.patches[1]?.body['note']).trim()).toBe('could not set');
      const all = everything(r);
      expect(all).not.toContain(TOKEN);
      expect(all).not.toContain('SITE_GATE_PASSWORD=');
    });

    it('strips a bare token from a failed close message', () => {
      const r = apply(
        [{ id: 1, kind: 'gate', args: close }],
        setup(
          gateDry('missing', false),
          { ok: false, error: { message: `failed with ${TOKEN} given` } },
          1
        )
      );
      expect(r.patches[1]?.body['status']).toBe('refused');
      expect(everything(r)).not.toContain(TOKEN);
    });

    const partial = (reason?: string) => ({
      ok: false,
      command: 'tenant gate',
      result: {
        summary: 'acme in production is only partly open',
        tenant: 'acme',
        failed: [],
        ...(reason ? { reason } : {})
      }
    });

    it('refuses a partial gate with the app it could not read', () => {
      const r = apply(
        [{ id: 1, kind: 'gate', args: { tenant: 'acme', action: 'open' } }],
        setup(
          gateDry('set', true),
          // 23 characters with a digit, past the password-shaped run length
          partial(
            'cdwr-headless-codeware2 not read on Fly: Error: unauthorized'
          ),
          1
        )
      );
      expect(r.patches[1]?.body['status']).toBe('refused');
      expect(r.patches[1]?.body['note']).toBe(
        'cdwr-headless-codeware2 not read on Fly: Error: unauthorized'
      );
    });

    it('replaces the password itself in the reason', () => {
      // A generated password can be all lowercase, so no shape gives it away
      const lower = 'qwertyuiopasdfghjklzxcvb';
      const r = apply(
        [{ id: 1, kind: 'gate', args: close }],
        setup(
          gateDry('missing', false),
          {
            ok: false,
            result: {
              password: lower,
              reason: `cdwr-cms-acme not read on Fly: Error: ${lower}`
            }
          },
          1
        )
      );
      expect(r.patches[1]?.body['note']).toBe(
        'cdwr-cms-acme not read on Fly: Error: …'
      );
      expect(everything(r)).not.toContain(lower);
    });

    it('falls back to the generic text without a reason', () => {
      const r = apply(
        [{ id: 1, kind: 'gate', args: { tenant: 'acme', action: 'open' } }],
        setup(gateDry('set', true), partial(), 1)
      );
      expect(r.patches[1]?.body['note']).toBe(
        'only partly applied, see cdwr history on the host'
      );
    });
  });
});

// ruleset_drift_note: one notice per distinct set of ruleset lines of the hold list main's ruleset doesn't cover
describe('run.sh ruleset_drift_note', () => {
  requireTools('zsh', 'jq');
  const FN =
    SCRIPT.match(/^ruleset_drift_note\(\) \{\n[\s\S]*?\n\}\n/m)?.[0] ?? '';
  let home: string;

  // Calls the note with each drift in turn, in one shell, as consecutive ticks would
  const run = (drifts: (object | null)[], check = false) =>
    spawnSync(
      'zsh',
      [
        '-c',
        [
          `HOME_DIR="${home}"; check=${check}`,
          'note() { print -r -- "$*" >> "$HOME_DIR/notes"; }',
          'notice() { print -r -- "$*" >> "$HOME_DIR/notices"; }',
          FN,
          ...drifts.map((d) => `ruleset_drift_note '${JSON.stringify(d)}'`)
        ].join('\n')
      ],
      { encoding: 'utf8' }
    );
  const read = (name: string) =>
    existsSync(join(home, name)) ? readFileSync(join(home, name), 'utf8') : '';
  const notices = () => read('notices').split('\n').filter(Boolean);

  const drift = { missing: ['a/**', 'b'] };
  const clear = { missing: [] };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'drift-note-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('is in run.sh', () => {
    expect(FN).not.toBe('');
  });

  it('writes the drift with the time', () => {
    run([drift]);
    const written = JSON.parse(read('ruleset-drift.json'));
    expect(written).toMatchObject(drift);
    expect(written.at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(existsSync(join(home, 'ruleset-drift.json.tmp'))).toBe(false);
  });

  it('notices a drift once, naming the globs', () => {
    run([drift, drift, drift]);
    expect(notices()).toEqual([
      "action watch main's ruleset does not cover these ruleset lines of the hold list: a/**, b"
    ]);
    expect(read('notes')).toContain('watch: ruleset drift');
  });

  it('notices a changed drift', () => {
    run([drift, { missing: ['a/**'] }]);
    expect(notices()).toHaveLength(2);
  });

  it('reads a stamp an older run wrote with extra as the same drift', () => {
    writeFileSync(
      join(home, 'ruleset-drift-notified'),
      JSON.stringify({ missing: ['a/**', 'b'], extra: ['c'] })
    );
    run([drift]);
    expect(notices()).toEqual([]);
  });

  it('notices again after it cleared and returned', () => {
    run([drift, clear, drift]);
    expect(notices()).toHaveLength(2);
  });

  it('says nothing when covered, and still writes the file', () => {
    run([clear, clear]);
    expect(notices()).toEqual([]);
    expect(read('notes')).toBe('');
    expect(JSON.parse(read('ruleset-drift.json'))).toMatchObject(clear);
    expect(existsSync(join(home, 'ruleset-drift-notified'))).toBe(false);
  });

  it('replaces the last drift with an unread mark, keeping the stamp', () => {
    run([drift, null, drift]);
    expect(notices()).toHaveLength(1);
    run([null]);
    expect(JSON.parse(read('ruleset-drift.json'))).toEqual({
      at: expect.stringMatching(/Z$/),
      unread: true
    });
  });

  it('does nothing under --check', () => {
    run([drift], true);
    expect(notices()).toEqual([]);
    expect(existsSync(join(home, 'ruleset-drift.json'))).toBe(false);
  });
});

// guard_view: the `guard` field of the queue view
describe('run.sh guard_view', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;

  const run = (setup = '') =>
    spawnSync(
      'zsh',
      [
        '-c',
        [
          `HOME_DIR="${home}"; WATCH_DIR="${DIR}"`,
          `watch() { jq -L "${DIR}" "$@"; }`,
          'main_capabilities() { print -r -- \'{"widened":[],"narrowed":[],"unchanged":true}\'; }',
          setup,
          fn('guard_view'),
          'guard_view; print -r -- "rc=$?"'
        ].join('\n')
      ],
      { encoding: 'utf8' }
    );
  const view = (out: string) => JSON.parse(out.split('\nrc=')[0]);

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'guard-view-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('holds the installed hold list, the areas, the config and the capabilities', () => {
    const result = run(
      'GUARD_CONFIG=\'{"holds":[],"areas":[]}\'; GUARD_CONFIG_ERROR=""'
    );
    expect(result.stdout).toContain('rc=0');
    const guard = view(result.stdout);
    expect(guard.at).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(guard.holds.length).toBeGreaterThan(0);
    expect(
      guard.holds.find((h: { glob: string }) =>
        h.glob.endsWith('guard-config.sh')
      )
    ).toMatchObject({ kernel: true });
    expect(guard.areas.map((a: { area: string }) => a.area)).toEqual([
      'skills',
      'agents',
      'queue',
      'desk',
      'cms',
      'headless'
    ]);
    expect(guard.config).toEqual({ holds: [], areas: [] });
    expect(guard.configError).toBeNull();
    expect(guard.capabilities).toMatchObject({ unchanged: true });
    expect(guard.held).toEqual([]);
  });

  it('says the config was not read when this run did not read it', () => {
    const guard = view(run().stdout);
    expect(guard.config).toBeNull();
    expect(guard.configError).toBe('the guard config was not read');
  });

  it('has null capabilities when they could not be read, and the held PRs', () => {
    writeFileSync(
      join(home, 'guard-held.json'),
      JSON.stringify([{ ticket: 'COD-1', pr: 12, reason: 'r', widened: [] }])
    );
    const guard = view(run('main_capabilities() { return 1; }').stdout);
    expect(guard.capabilities).toBeNull();
    expect(guard.held).toHaveLength(1);
  });
});

// The apply list: the items of a merged PR's hand-off comment that the scheduler applies itself
describe('run.sh apply list', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  const AQ = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  requireTools('zsh', 'jq');
  const SHA = 'a'.repeat(40);
  const TAG = `sha-${'b'.repeat(40)}`;
  const MIGRATION =
    'tools/cdwr/agent-queue/supabase/migrations/20261120120000_applied_migrations.sql';
  let home: string;

  // apply_app and apply_secret_key are one-line functions
  const ONE_LINERS = ['apply_app', 'apply_secret_key'].map(
    (name) =>
      SCRIPT.match(new RegExp(`^${name}\\(\\) \\{.*\\}$`, 'm'))?.[0] ?? ''
  );
  const FNS = [
    'apply_secret_argv',
    'apply_argv',
    'apply_cdwr',
    'apply_deploy_state',
    'apply_self_deploy',
    'apply_nuc',
    'apply_item',
    'apply_tick',
    'apply_list',
    'desk_cdwr',
    'desk_platform_on',
    'watch',
    'watch_err'
  ]
    .map(fn)
    .concat(ONE_LINERS);

  const write = (name: string, content: string, mode?: number) => {
    mkdirSync(join(home, name, '..'), { recursive: true });
    writeFileSync(join(home, name), content);
    if (mode) chmodSync(join(home, name), mode);
  };
  const file = (name: string) =>
    existsSync(join(home, name))
      ? readFileSync(join(home, name), 'utf8').trim()
      : null;
  const lines = (name: string) =>
    (file(name) ?? '').split('\n').filter(Boolean);

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'apply-list-'));
    write(
      'nx.json',
      JSON.stringify({ release: { groups: { apps: { projects: ['cms'] } } } })
    );
    mkdirSync(
      join(home, 'tools/cdwr/agent-queue/supabase/functions/desk-notify'),
      { recursive: true }
    );
    mkdirSync(join(home, 'tools/cdwr/agent-queue/supabase/functions/_shared'), {
      recursive: true
    });
    // Fakes for cdwr (node) and git; their answers are files in the temp home
    write(
      'bin/node',
      [
        '#!/bin/sh',
        `echo "$*" >> "${home}/node.calls"`,
        'case "$*" in',
        `  *--dry-run*) cat "${home}/dry.json" ;;`,
        `  *) cat "${home}/real.json"; exit $(cat "${home}/node.rc") ;;`,
        'esac'
      ].join('\n'),
      0o755
    );
    write(
      'bin/git',
      [
        '#!/bin/sh',
        'case "$*" in',
        `  *"diff --quiet"*) exit $(cat "${home}/git.diff.rc") ;;`,
        `  *" HEAD") exit $(cat "${home}/git.head.rc") ;;`,
        `  *) exit $(cat "${home}/git.tag.rc") ;;`,
        'esac'
      ].join('\n'),
      0o755
    );
    write('dry.json', '{}');
    write('real.json', '{}');
    write('node.rc', '0');
    write('git.head.rc', '0');
    write('git.tag.rc', '0');
    write('git.diff.rc', '0');
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const run = (
    body: string[],
    env: Record<string, string> = {},
    stubs: string[] = []
  ) =>
    spawnSync(
      'zsh',
      [
        '-c',
        [
          `HOME_DIR="${home}"; REPO="${home}"; LOGS="${home}"; WATCH_DIR="${AQ}"; APPLY_WAIT_SECS=10800`,
          'telemetry_host() { print -r -- nuc; }',
          ...FNS,
          ...stubs,
          ...body
        ].join('\n')
      ],
      {
        encoding: 'utf8',
        env: {
          PATH: `${join(home, 'bin')}:${process.env['PATH'] ?? ''}`,
          HOME: home,
          ...env
        }
      }
    );

  const item = (
    kind: string,
    args: string[],
    extra: Record<string, unknown> = {}
  ) => ({
    spec: [kind, ...args].join(' '),
    kind,
    args,
    afterDeploy: false,
    status: 'pending',
    ...extra
  });

  describe('apply_argv', () => {
    const argv = (kind: string, args: (string | number)[]) => {
      const r = run(
        ['apply_argv "$ITEM"; print -r -- "rc=$?"'],
        { ITEM: JSON.stringify({ kind, args }) },
        []
      );
      const out = r.stdout.trimEnd().split('\n');
      return { rc: out.pop(), out };
    };

    it.each([
      ['restart', ['cdwr-cms'], ['fly', 'restart', 'cdwr-cms']],
      [
        'restart',
        ['cdwr-headless-moon'],
        ['fly', 'restart', 'cdwr-headless-moon']
      ],
      ['restart', ['cdwr-cms-acme'], ['fly', 'restart', 'cdwr-cms-acme']],
      [
        'scale',
        ['cdwr-headless-moon', '2'],
        ['fly', 'scale', 'cdwr-headless-moon', '2']
      ],
      [
        'deploy-workflow',
        ['cms', 'production'],
        ['fly', 'deploy', 'cms', '--env', 'production']
      ],
      [
        'supabase-migration',
        [MIGRATION],
        ['agent', 'supabase-migrate', MIGRATION]
      ],
      ['supabase-function', ['desk-notify'], []],
      ['agent-deploy', [], []],
      [
        'secret-copy',
        ['production', '/apps/cms', 'DATABASE_URL', 'DIRECT_DATABASE_URL'],
        [
          'infisical',
          'copy-secret',
          '--env',
          'production',
          '--folder',
          '/apps/cms',
          '--from',
          'DATABASE_URL',
          '--to',
          'DIRECT_DATABASE_URL'
        ]
      ],
      [
        'secret-rewrite',
        [
          'production',
          '/apps/cms',
          'DATABASE_URL',
          'host=aws-0-eu-central-1.pooler.supabase.com',
          'port=6543',
          'user=postgres.abcdefgh'
        ],
        [
          'infisical',
          'rewrite-url',
          '--env',
          'production',
          '--folder',
          '/apps/cms',
          '--key',
          'DATABASE_URL',
          '--host',
          'aws-0-eu-central-1.pooler.supabase.com',
          '--port',
          '6543',
          '--user',
          'postgres.abcdefgh'
        ]
      ],
      [
        'secret-rewrite',
        ['preview', '/tenants/acme/apps/cms', 'DATABASE_URL', 'port=6543'],
        [
          'infisical',
          'rewrite-url',
          '--env',
          'preview',
          '--folder',
          '/tenants/acme/apps/cms',
          '--key',
          'DATABASE_URL',
          '--port',
          '6543'
        ]
      ],
      [
        'secret-set',
        ['production', '/apps/cms', 'DATABASE_POOL_MAX', '4'],
        [
          'infisical',
          'set-config',
          '--env',
          'production',
          '--folder',
          '/apps/cms',
          '--key',
          'DATABASE_POOL_MAX',
          '--value',
          '4'
        ]
      ],
      [
        'secret-set',
        ['production', '/apps/cms', 'POOL', 'https://a.b/path'],
        [
          'infisical',
          'set-config',
          '--env',
          'production',
          '--folder',
          '/apps/cms',
          '--key',
          'POOL',
          '--value',
          'https://a.b/path'
        ]
      ],
      [
        'secret-rewrite',
        ['production', '/apps/cms', 'DATABASE_URL', 'port=6543'],
        [
          'infisical',
          'rewrite-url',
          '--env',
          'production',
          '--folder',
          '/apps/cms',
          '--key',
          'DATABASE_URL',
          '--port',
          '6543'
        ]
      ],
      [
        'secret-set',
        ['production', '/apps/cms', 'PUBLIC_URL', 'https://example.com/a@b'],
        [
          'infisical',
          'set-config',
          '--env',
          'production',
          '--folder',
          '/apps/cms',
          '--key',
          'PUBLIC_URL',
          '--value',
          'https://example.com/a@b'
        ]
      ],
      ['nuc-install', [], []]
    ])('prints the argv of %s %j', (kind, args, expected) => {
      const r = argv(kind, args);
      expect(r.rc).toBe('rc=0');
      expect(r.out).toEqual(expected);
    });

    it.each([
      ['restart', ['cdwr-agent']],
      ['restart', ['cdwr-builder']],
      ['restart', ['cdwr-cms;rm']],
      ['restart', ['-a']],
      ['restart', []],
      ['restart', ['cdwr-cms', 'extra']],
      ['scale', ['cdwr-cms', '0']],
      ['scale', ['cdwr-cms', '5']],
      ['scale', ['cdwr-cms']],
      ['scale', ['cdwr-agent', '2']],
      ['deploy-workflow', ['web', 'production']],
      ['deploy-workflow', ['cms', 'preview']],
      ['deploy-workflow', ['cms']],
      [
        'supabase-migration',
        ['tools/cdwr/agent-queue/other/20261120120000_x.sql']
      ],
      [
        'supabase-migration',
        ['tools/cdwr/agent-queue/supabase/migrations/../20261120120000_x.sql']
      ],
      [
        'supabase-migration',
        ['tools/cdwr/agent-queue/supabase/migrations/2026_x.sql']
      ],
      ['supabase-migration', []],
      ['supabase-function', ['_shared']],
      ['supabase-function', ['missing']],
      ['supabase-function', []],
      ['agent-deploy', ['x']],
      ['frobnicate', []],
      ['secret-copy', ['development', '/apps/cms', 'A_B', 'C_D']],
      ['secret-copy', ['production', '/agent-queue', 'A_B', 'C_D']],
      ['secret-copy', ['production', '/apps/cms', 'A_B']],
      ['secret-copy', ['production', '/apps/cms', 'DEPLOY_ENABLED', 'C_D']],
      ['secret-copy', ['production', '/apps/cms', 'A_B', 'SITE_GATE_PASSWORD']],
      ['secret-copy', ['production', '/apps/cms', 'a_b', 'C_D']],
      ['secret-copy', ['production', '/apps/Cms', 'A_B', 'C_D']],
      ['secret-copy', ['production', '/tenants/x/cms', 'A_B', 'C_D']],
      ['secret-rewrite', ['production', '/apps/cms', 'DATABASE_URL']],
      [
        'secret-rewrite',
        ['production', '/apps/cms', 'DATABASE_URL', 'password=x']
      ],
      [
        'secret-rewrite',
        ['production', '/apps/cms', 'DATABASE_URL', 'port=1', 'port=2']
      ],
      [
        'secret-rewrite',
        ['production', '/apps/cms', 'DATABASE_URL', 'port=65536']
      ],
      ['secret-rewrite', ['production', '/apps/cms', 'DATABASE_URL', 'port=0']],
      [
        'secret-rewrite',
        ['production', '/apps/cms', 'DATABASE_URL', 'host=a b']
      ],
      [
        'secret-rewrite',
        [
          'production',
          '/apps/cms',
          'DATABASE_URL',
          'host=a',
          'port=1',
          'user=u',
          'x=y'
        ]
      ],
      [
        'secret-rewrite',
        ['production', '/apps/cms', 'DEPLOY_ENABLED', 'port=1']
      ],
      ['secret-set', ['production', '/apps/cms', 'API_TOKEN', '4']],
      ['secret-set', ['production', '/apps/cms', 'ADMIN_PASSWORD', 'true']],
      ['secret-set', ['production', '/apps/cms', 'SIGNING_KEY', '4']],
      ['secret-set', ['production', '/apps/cms', 'HOOK_SECRET', 'true']],
      ['secret-set', ['production', '/apps/cms', 'DEPLOY_ENABLED', 'true']],
      ['secret-set', ['production', '/apps/cms', 'X_URL', 'https://u:p@h/x']],
      ['secret-set', ['production', '/apps/cms', 'X_URL', 'https://u@h']],
      ['secret-set', ['production', '/apps/cms', 'X_URL', '4']],
      ['secret-set', ['production', '/apps/cms', 'X_URL', 'http://h']],
      ['secret-set', ['production', '/apps/cms', 'X_LEVEL', 'verbose']],
      ['secret-set', ['production', '/apps/cms', 'X_LEVEL', '4 5']],
      ['secret-set', ['production', '/apps/cms', 'X_LEVEL']],
      [
        'secret-rewrite',
        ['production', '/apps/cms', 'DATABASE_URL', 'port=06543']
      ],
      [
        'secret-set',
        ['production', '/apps/cms', 'X_LEVEL', 'https://x.com?u@p']
      ],
      [
        'secret-set',
        [
          'production',
          '/apps/cms',
          'X_LEVEL',
          'https://hooks.example.com/x?token=abc'
        ]
      ],
      [
        'secret-set',
        ['production', '/apps/cms', 'X_LEVEL', 'https://a.b/#k=v']
      ],
      ['nuc-install', ['x']]
    ])('refuses %s %j', (kind, args) => {
      const r = argv(kind, args);
      expect(r.rc).toBe('rc=1');
      expect(r.out).toEqual([]);
    });
  });

  describe('apply_item', () => {
    const restartDry = {
      ok: true,
      plan: {
        json: {
          app: 'cdwr-cms',
          environment: 'production',
          machines: [{ id: 'm1', state: 'started', sha: 'abc' }]
        }
      }
    };
    const entry = (at = new Date().toISOString()) =>
      JSON.stringify({ apply: { sha: SHA, at } });
    const CREDS =
      'typeset +x DESK_FLY_TOKEN=fly-desk DESK_INFISICAL_CLIENT_ID=i DESK_INFISICAL_CLIENT_SECRET=s DESK_INFISICAL_PROJECT_ID=p';

    const apply = (
      it_: Record<string, unknown>,
      opts: {
        entry?: string;
        creds?: boolean;
        deployState?: string;
        env?: Record<string, string>;
      } = {}
    ) => {
      const r = run(
        ['res="$(apply_item "$ENTRY" "$ITEM")"; print -r -- "$res"'],
        {
          ENTRY: opts.entry ?? entry(),
          ITEM: JSON.stringify(it_),
          ...opts.env
        },
        [
          ...(opts.creds === false ? [] : [CREDS]),
          ...(opts.deployState
            ? [`apply_deploy_state() { print -r -- ${opts.deployState}; }`]
            : [])
        ]
      );
      return r.stdout.trim();
    };
    const nodeCalls = () => lines('node.calls');
    const restart = item('restart', ['cdwr-cms']);

    it('waits while the checkout lacks the merge', () => {
      write('git.head.rc', '1');
      write('dry.json', JSON.stringify(restartDry));
      expect(apply(restart)).toBe('wait');
      expect(nodeCalls()).toEqual([]);
    });

    it.each([
      ['null', JSON.stringify({ apply: { sha: null } })],
      ['short', JSON.stringify({ apply: { sha: 'abc1234' } })],
      ['missing', JSON.stringify({ apply: {} })]
    ])('refuses without a merge commit sha (%s)', (_n, e) => {
      expect(apply(restart, { entry: e })).toBe('refused no merge commit');
    });

    it('applies a restart after an ok dry run', () => {
      write('dry.json', JSON.stringify(restartDry));
      write('real.json', JSON.stringify({ ok: true, result: { app: 'x' } }));
      expect(apply(restart)).toMatch(/^applied \d{4}-\d\d-\d\dT\d\d:\d\dZ$/);
      expect(nodeCalls()).toEqual([
        'tools/cdwr/bin/cdwr.mjs fly restart cdwr-cms --dry-run --yes --json',
        'tools/cdwr/bin/cdwr.mjs fly restart cdwr-cms --yes --json'
      ]);
    });

    it('says already when the scale is at its target', () => {
      write(
        'dry.json',
        JSON.stringify({
          ok: true,
          plan: {
            json: {
              app: 'cdwr-cms',
              environment: 'production',
              count: 2,
              target: 2
            }
          }
        })
      );
      expect(apply(item('scale', ['cdwr-cms', '2']))).toBe('applied already 2');
      expect(nodeCalls()).toHaveLength(1);
      expect(nodeCalls()[0]).toContain('--dry-run');
    });

    it('scales when the count differs', () => {
      write(
        'dry.json',
        JSON.stringify({
          ok: true,
          plan: {
            json: {
              app: 'cdwr-cms',
              environment: 'production',
              count: 1,
              target: 2
            }
          }
        })
      );
      write('real.json', JSON.stringify({ ok: true, result: { count: 2 } }));
      expect(apply(item('scale', ['cdwr-cms', '2']))).toMatch(/^applied 20/);
      expect(nodeCalls()).toHaveLength(2);
    });

    it('refuses on the dry run verdict, no real call', () => {
      write(
        'dry.json',
        JSON.stringify({ ok: false, error: { message: 'no such app' } })
      );
      expect(apply(restart)).toBe('refused the dry run failed: no such app');
      expect(nodeCalls()).toHaveLength(1);
    });

    it('refuses when the dry run prints nothing', () => {
      write('bin/node', '#!/bin/sh\nexit 1', 0o755);
      expect(apply(restart)).toBe('refused the dry run printed nothing');
    });

    it('refuses with the message of a failing call', () => {
      write('dry.json', JSON.stringify(restartDry));
      write(
        'real.json',
        JSON.stringify({ ok: false, error: { message: 'fly · is\ndown' } })
      );
      write('node.rc', '1');
      expect(apply(restart)).toBe('refused fly - is down');
    });

    it('refuses with cdwr failed without a message', () => {
      write('dry.json', JSON.stringify(restartDry));
      write('real.json', '{"ok":false}');
      write('node.rc', '1');
      expect(apply(restart)).toBe('refused cdwr failed');
    });

    it('refuses without the desk Fly token', () => {
      write('dry.json', JSON.stringify(restartDry));
      expect(apply(restart, { creds: false })).toBe(
        'refused no DESK_FLY_TOKEN on nuc'
      );
      expect(nodeCalls()).toEqual([]);
    });

    it('restarts with the Fly token alone', () => {
      write('dry.json', JSON.stringify(restartDry));
      write('real.json', '{"ok":true}');
      const r = run(
        ['res="$(apply_item "$ENTRY" "$ITEM")"; print -r -- "$res"'],
        { ENTRY: entry(), ITEM: JSON.stringify(restart) },
        ['typeset +x DESK_FLY_TOKEN=fly-desk']
      );
      expect(r.stdout.trim()).toMatch(/^applied /);
    });

    describe('the secret kinds', () => {
      const setItem = item('secret-set', [
        'production',
        '/apps/cms',
        'DATABASE_POOL_MAX',
        '4'
      ]);
      const setDry = {
        ok: true,
        plan: {
          json: {
            environment: 'production',
            folder: '/apps/cms',
            key: 'DATABASE_POOL_MAX',
            state: 'absent',
            value: '4'
          }
        }
      };

      it.each([
        ['DESK_INFISICAL_CLIENT_ID'],
        ['DESK_INFISICAL_CLIENT_SECRET'],
        ['DESK_INFISICAL_PROJECT_ID']
      ])('refuses without %s', (name) => {
        write('dry.json', JSON.stringify(setDry));
        const creds = CREDS.split(' ')
          .filter((c) => !c.startsWith(`${name}=`))
          .join(' ');
        const r = run(
          ['res="$(apply_item "$ENTRY" "$ITEM")"; print -r -- "$res"'],
          { ENTRY: entry(), ITEM: JSON.stringify(setItem) },
          [creds]
        );
        expect(r.stdout.trim()).toBe(`refused no ${name} on nuc`);
        expect(nodeCalls()).toEqual([]);
      });

      it('names the Infisical credentials and empties the Fly and Supabase ones', () => {
        write(
          'bin/node',
          [
            '#!/bin/sh',
            `echo "$*" >> "${home}/node.calls"`,
            'case "$*" in',
            `  *--dry-run*) env > "${home}/node.dry.env"; cat "${home}/dry.json" ;;`,
            `  *) env > "${home}/node.env"; cat "${home}/real.json" ;;`,
            'esac'
          ].join('\n'),
          0o755
        );
        write('dry.json', JSON.stringify(setDry));
        write(
          'real.json',
          JSON.stringify({ ok: true, result: { outcome: 'set to 4' } })
        );
        const r = run(
          ['res="$(apply_item "$ENTRY" "$ITEM")"; print -r -- "$res"'],
          { ENTRY: entry(), ITEM: JSON.stringify(setItem) },
          [
            CREDS,
            'typeset +x DESK_SUPABASE_DB_URL=postgres://x',
            'FLY_API_TOKEN=leak'
          ]
        );
        expect(r.stdout.trim()).toMatch(
          /^applied \d{4}-\d\d-\d\dT\d\d:\d\dZ, set to 4$/
        );
        expect(nodeCalls()).toEqual([
          'tools/cdwr/bin/cdwr.mjs infisical set-config --env production --folder /apps/cms --key DATABASE_POOL_MAX --value 4 --dry-run --yes --json',
          'tools/cdwr/bin/cdwr.mjs infisical set-config --env production --folder /apps/cms --key DATABASE_POOL_MAX --value 4 --yes --json'
        ]);
        for (const name of ['node.dry.env', 'node.env']) {
          const env = file(name) ?? '';
          expect(env).toContain('INFISICAL_CLIENT_ID=i\n');
          expect(env).toContain('INFISICAL_CLIENT_SECRET=s\n');
          expect(env).toContain('INFISICAL_PROJECT_ID=p\n');
          expect(env).toContain('INFISICAL_SERVICE_TOKEN=\n');
          expect(env).toContain('FLY_API_TOKEN=\n');
          expect(env).toContain('FLY_ACCESS_TOKEN=\n');
          expect(env).toContain('AGENT_SUPABASE_DB_URL=\n');
        }
      });

      it('ticks an already-there verdict without applying', () => {
        write(
          'dry.json',
          JSON.stringify({
            ...setDry,
            plan: { json: { ...setDry.plan.json, state: 'same' } }
          })
        );
        expect(apply(setItem)).toBe('applied already set');
        expect(nodeCalls()).toHaveLength(1);
      });

      it('refuses a verdict that is not ok or already', () => {
        write(
          'dry.json',
          JSON.stringify({
            ...setDry,
            plan: { json: { ...setDry.plan.json, value: '5' } }
          })
        );
        expect(apply(setItem)).toBe('refused the dry run read another value');
      });

      it('still refuses a migration that is already applied', () => {
        write(
          'dry.json',
          JSON.stringify({
            ok: true,
            plan: {
              json: {
                environment: 'production',
                file: MIGRATION,
                applied: true,
                dryRun: null
              }
            }
          })
        );
        const r = run(
          ['res="$(apply_item "$ENTRY" "$ITEM")"; print -r -- "$res"'],
          {
            ENTRY: entry(),
            ITEM: JSON.stringify(item('supabase-migration', [MIGRATION]))
          },
          ['typeset +x DESK_SUPABASE_DB_URL=postgres://x']
        );
        expect(r.stdout.trim()).toBe('refused already applied');
      });
    });

    it('refuses a migration without a database url', () => {
      expect(apply(item('supabase-migration', [MIGRATION]))).toBe(
        'refused no DESK_SUPABASE_DB_URL on nuc'
      );
    });

    it('refuses a migration whose file changed after the merge', () => {
      write('git.diff.rc', '1');
      const r = run(
        ['res="$(apply_item "$ENTRY" "$ITEM")"; print -r -- "$res"'],
        {
          ENTRY: entry(),
          ITEM: JSON.stringify(item('supabase-migration', [MIGRATION]))
        },
        ['typeset +x DESK_SUPABASE_DB_URL=postgres://x']
      );
      expect(r.stdout.trim()).toBe('refused the file changed after the merge');
      expect(nodeCalls()).toEqual([]);
    });

    it('refuses supabase-function as not enabled', () => {
      expect(apply(item('supabase-function', ['desk-notify']))).toBe(
        'refused not enabled'
      );
    });

    describe('agent-deploy', () => {
      const deploy = item('agent-deploy', []);

      it('refuses without deploy.json', () => {
        expect(apply(deploy)).toBe('refused no self-deploy on this host');
      });

      it('applies once the tag contains the merge', () => {
        write('deploy.json', JSON.stringify({ phase: 'ok', tag: TAG }));
        expect(apply(deploy)).toBe(`applied deployed ${TAG}`);
      });

      it('waits while the tag lacks the merge', () => {
        write('deploy.json', JSON.stringify({ phase: 'ok', tag: TAG }));
        write('git.tag.rc', '1');
        expect(apply(deploy)).toBe('wait');
      });

      it('waits for a tag that is not a sha', () => {
        write('deploy.json', JSON.stringify({ phase: 'ok', tag: 'latest' }));
        expect(apply(deploy)).toBe('wait');
      });

      it('refuses a failed roll-out', () => {
        write('deploy.json', JSON.stringify({ phase: 'stuck', tag: TAG }));
        expect(apply(deploy)).toBe(`refused self-deploy of ${TAG}: stuck`);
      });

      it('refuses after the wait limit', () => {
        write('deploy.json', JSON.stringify({ phase: 'ok', tag: TAG }));
        write('git.tag.rc', '1');
        const old = new Date(Date.now() - 4 * 3600_000).toISOString();
        expect(apply(deploy, { entry: entry(old) })).toBe(
          'refused no self-deploy within 3 hours'
        );
      });
    });

    describe('nuc-install', () => {
      const install = item('nuc-install', []);
      const nuc = (phase: string, main = 'f'.repeat(40)) =>
        write(
          'nuc-apply.json',
          JSON.stringify({ sha: 'e'.repeat(40), main, phase, changed: [] })
        );

      it('refuses without nuc-apply.json', () => {
        expect(apply(install)).toBe('refused no nuc-apply on this host');
      });

      it('applies once a clean run read a main with the merge', () => {
        nuc('ok');
        expect(apply(install)).toBe('applied installed eeeeeee');
      });

      it('waits while its main lacks the merge', () => {
        nuc('ok');
        write('git.tag.rc', '1');
        expect(apply(install)).toBe('wait');
      });

      it('waits for a main that is not a sha', () => {
        nuc('ok', 'main');
        expect(apply(install)).toBe('wait');
      });

      it('refuses a failed run', () => {
        nuc('failed');
        expect(apply(install)).toBe('refused nuc-apply of eeeeeee: failed');
      });

      it('refuses after the wait limit', () => {
        nuc('ok');
        write('git.tag.rc', '1');
        const old = new Date(Date.now() - 4 * 3600_000).toISOString();
        expect(apply(install, { entry: entry(old) })).toBe(
          'refused no nuc-apply within 3 hours'
        );
      });
    });

    describe('after-deploy', () => {
      const scale = item('scale', ['cdwr-cms', '2'], { afterDeploy: true });

      it('waits on wait', () => {
        expect(apply(scale, { deployState: 'wait' })).toBe('wait');
        expect(nodeCalls()).toEqual([]);
      });

      it('refuses on failed', () => {
        expect(apply(scale, { deployState: 'failed' })).toBe(
          'refused production deploy failed'
        );
      });

      it('refuses a deploy that never came', () => {
        const old = new Date(Date.now() - 4 * 3600_000).toISOString();
        expect(apply(scale, { deployState: 'wait', entry: entry(old) })).toBe(
          'refused no production deploy within 3 hours'
        );
      });

      it('goes on once the deploy is ok', () => {
        write(
          'dry.json',
          JSON.stringify({
            ok: true,
            plan: {
              json: {
                app: 'cdwr-cms',
                environment: 'production',
                count: 2,
                target: 2
              }
            }
          })
        );
        expect(apply(scale, { deployState: 'ok' })).toBe('applied already 2');
      });
    });
  });

  describe('apply_list', () => {
    // apply_item answers per spec from RES, apply_tick records its arguments
    const list = (
      items: Record<string, unknown>[],
      res: Record<string, string>,
      opts: { tickRc?: number; saveRc?: number; apply?: object } = {}
    ) => {
      const entry = {
        pr: 5,
        apply: {
          commentId: 'c1',
          sha: SHA,
          items,
          left: [],
          invalid: null,
          done: false,
          ...opts.apply
        }
      };
      const r = run(
        ['apply_list COD-9 "$ENTRY"'],
        { ENTRY: JSON.stringify(entry), RES: JSON.stringify(res) },
        [
          'apply_item() { print -r -- "$(jq -r .spec <<<"$2")" >> "' +
            home +
            '/item.calls"; jq -r --arg s "$(jq -r .spec <<<"$2")" \'.[$s] // ""\' <<<"$RES"; }',
          `apply_tick() { print -r -- "$*" >> "${home}/tick.calls"; return ${opts.tickRc ?? 0}; }`,
          `apply_save() { print -r -- "$1" >> "${home}/save.calls"; return ${opts.saveRc ?? 0}; }`,
          // The checkout has the merge, and the PR's files read as none added
          'git() { return 0; }',
          'gh_identity() { return 0; }',
          'gh() { return 0; }',
          'note() { :; }',
          'record() { :; }',
          `own_event() { print -r -- "$1" >> "${home}/own.calls"; }`,
          `notice() { print -r -- "$1|$3" >> "${home}/notices"; }`
        ]
      );
      return {
        own: lines('own.calls').map(
          (l) => JSON.parse(l) as Record<string, unknown>
        ),
        out: JSON.parse(r.stdout.trim().split('\n').pop() ?? '{}') as {
          apply: {
            done: boolean;
            told?: boolean;
            invalid: string | null;
            items: { status: string; outcome?: string; ticked?: boolean }[];
          };
        },
        ticks: lines('tick.calls'),
        items: lines('item.calls'),
        saves: lines('save.calls'),
        notices: lines('notices')
      };
    };
    const a = item('restart', ['cdwr-cms']);
    const b = item('restart', ['cdwr-headless-moon']);

    it('replays the four items of a database split without a value in comment, notice or notes', () => {
      const SECRET = 'postgres://postgres:S3cret@db.x/postgres';
      const F = '/apps/cms';
      const items = [
        item('secret-copy', [
          'production',
          F,
          'DATABASE_URL',
          'DIRECT_DATABASE_URL'
        ]),
        item('secret-rewrite', [
          'production',
          F,
          'DATABASE_URL',
          'host=aws-0-eu-central-1.pooler.supabase.com',
          'port=6543',
          'user=postgres.abcdefgh'
        ]),
        item('secret-set', ['production', F, 'DATABASE_POOL_MAX', '4']),
        item('restart', ['cdwr-cms'])
      ];
      const dry = (json: unknown) =>
        JSON.stringify({ ok: true, plan: { json } });
      const at = { environment: 'production', folder: F, debug: SECRET };
      const answers: Record<string, string> = {
        'copy-secret': dry({
          ...at,
          from: 'DATABASE_URL',
          to: 'DIRECT_DATABASE_URL',
          state: 'absent'
        }),
        'rewrite-url': dry({
          ...at,
          key: 'DATABASE_URL',
          state: 'different',
          shape: {
            host: {
              from: 'db.x',
              to: 'aws-0-eu-central-1.pooler.supabase.com'
            },
            port: { from: '5432', to: '6543' },
            userChanged: true,
            passwordKept: true
          }
        }),
        'set-config': dry({
          ...at,
          key: 'DATABASE_POOL_MAX',
          state: 'absent',
          value: '4'
        }),
        restart: dry({
          environment: 'production',
          app: 'cdwr-cms',
          machines: [{ id: 'm1' }]
        })
      };
      for (const [k, v] of Object.entries(answers)) write(`dry.${k}.json`, v);
      const real = (outcome?: string) =>
        JSON.stringify({
          ok: true,
          result: { ...(outcome ? { outcome } : {}), value: SECRET }
        });
      write(
        'real.copy-secret.json',
        real('copied DATABASE_URL to DIRECT_DATABASE_URL')
      );
      write(
        'real.rewrite-url.json',
        real('rewrote DATABASE_URL: host, port, user')
      );
      write('real.set-config.json', real('set DATABASE_POOL_MAX'));
      write('real.restart.json', JSON.stringify({ ok: true }));
      write(
        'bin/node',
        [
          '#!/bin/sh',
          `echo "$*" >> "${home}/node.calls"`,
          'for k in copy-secret rewrite-url set-config restart; do',
          '  case "$*" in *" $k "*) key=$k ;; esac',
          'done',
          'case "$*" in',
          `  *--dry-run*) cat "${home}/dry.$key.json" ;;`,
          `  *) cat "${home}/real.$key.json" ;;`,
          'esac'
        ].join('\n'),
        0o755
      );
      const entry = {
        pr: 5,
        apply: {
          commentId: 'c1',
          sha: SHA,
          items,
          left: [],
          invalid: null,
          done: false
        }
      };
      const r = run(
        ['apply_list COD-830 "$ENTRY"'],
        { ENTRY: JSON.stringify(entry) },
        [
          'typeset +x DESK_FLY_TOKEN=fly-desk DESK_INFISICAL_CLIENT_ID=i DESK_INFISICAL_CLIENT_SECRET=s DESK_INFISICAL_PROJECT_ID=p',
          `apply_tick() { print -r -- "$*" >> "${home}/tick.calls"; return 0; }`,
          `apply_save() { return 0; }`,
          'git() { return 0; }',
          'gh_identity() { return 0; }',
          'gh() { return 0; }',
          `note() { print -r -- "$*" >> "${home}/notes"; }`,
          'record() { :; }',
          `notice() { print -r -- "$1|$3" >> "${home}/notices"; }`
        ]
      );
      const out = JSON.parse(r.stdout.trim().split('\n').pop() ?? '{}') as {
        apply: {
          done: boolean;
          items: { status: string; outcome: string }[];
        };
      };
      expect(out.apply.items.map((i) => i.status)).toEqual([
        'applied',
        'applied',
        'applied',
        'applied'
      ]);
      expect(out.apply.items[0]?.outcome).toMatch(
        /, copied DATABASE_URL to DIRECT_DATABASE_URL$/
      );
      expect(out.apply.items[2]?.outcome).toMatch(/, set DATABASE_POOL_MAX$/);
      const ticks = lines('tick.calls');
      expect(ticks).toHaveLength(4);
      expect(ticks[1]).toContain('rewrote DATABASE_URL: host, port, user');
      const notices = lines('notices');
      expect(notices).toHaveLength(1);
      expect(notices[0]).toContain(
        'secret-copy production /apps/cms DATABASE_URL'
      );
      const everything = [
        JSON.stringify(out),
        ...ticks,
        ...notices,
        ...lines('notes'),
        r.stdout,
        r.stderr
      ].join('\n');
      expect(everything).not.toContain('S3cret');
      expect(everything).not.toContain('postgres://postgres:');
    });

    it('marks a list with an invalid item and applies nothing', () => {
      const bad = item('restart', ['cdwr-cms;rm']);
      const r = list([a, bad], {
        [a.spec]: 'applied x',
        [bad.spec]: 'applied x'
      });
      expect(r.out.apply.invalid).toBe(
        'restart cdwr-cms;rm: not in the vocabulary'
      );
      expect(r.out.apply.done).toBe(true);
      expect(r.out.apply.items.map((i) => i.status)).toEqual([
        'pending',
        'pending'
      ]);
      expect(r.ticks).toEqual([]);
      expect(r.notices).toHaveLength(1);
      expect(r.notices[0]).toMatch(/^action\|COD-9: apply list not applied: /);
    });

    it('marks a migration the PR did not add as invalid', () => {
      const m = item('supabase-migration', [MIGRATION]);
      const r = list([m], { [m.spec]: 'applied x' });
      expect(r.out.apply.invalid).toBe(`${m.spec}: PR 5 did not add it`);
      expect(r.out.apply.done).toBe(true);
      expect(r.ticks).toEqual([]);
    });

    it('stops at the first refusal', () => {
      const r = list([a, b], {
        [a.spec]: 'refused nope',
        [b.spec]: 'applied x'
      });
      expect(r.out.apply.items).toEqual([
        expect.objectContaining({
          status: 'refused',
          outcome: 'refused: nope'
        }),
        expect.objectContaining({ status: 'pending' })
      ]);
      expect(r.out.apply.done).toBe(true);
      expect(r.ticks).toEqual(['c1 restart cdwr-cms refused: nope false']);
      expect(r.notices).toHaveLength(1);
      expect(r.notices[0]).toMatch(
        /^action\|COD-9: apply list stopped at restart cdwr-cms: nope/
      );
    });

    describe('own events', () => {
      it('records an invalid list as one refused event', () => {
        const bad = item('restart', ['cdwr-cms;rm']);
        const r = list([a, bad], { [a.spec]: 'applied x' });
        expect(r.own).toEqual([
          {
            event_id: 'apply:COD-9:c1:invalid',
            kind: 'apply',
            ticket: 'COD-9',
            pr: 5,
            target: 'the apply list',
            result: 'refused',
            reason: 'restart cdwr-cms;rm: not in the vocabulary'
          }
        ]);
      });

      it('records an applied and a refused item', () => {
        const r = list([a, b], {
          [a.spec]: 'applied 2026-11-20T07:12Z',
          [b.spec]: 'refused nope'
        });
        expect(r.own).toEqual([
          {
            event_id: 'apply:COD-9:c1:0',
            kind: 'apply',
            ticket: 'COD-9',
            pr: 5,
            target: a.spec,
            result: 'applied',
            reason: null
          },
          {
            event_id: 'apply:COD-9:c1:1',
            kind: 'apply',
            ticket: 'COD-9',
            pr: 5,
            target: b.spec,
            result: 'refused',
            reason: 'nope'
          }
        ]);
      });

      it('records nothing for a waiting item', () => {
        expect(list([a], { [a.spec]: 'wait' }).own).toEqual([]);
      });
    });

    it('is done with a summary when all applied', () => {
      const r = list([a, b], {
        [a.spec]: 'applied 2026-11-20T07:12Z',
        [b.spec]: 'applied already 2'
      });
      expect(r.out.apply.items.map((i) => i.status)).toEqual([
        'applied',
        'applied'
      ]);
      expect(r.out.apply.done).toBe(true);
      expect(r.ticks).toEqual([
        'c1 restart cdwr-cms 2026-11-20T07:12Z true',
        'c1 restart cdwr-headless-moon already 2 true'
      ]);
      expect(r.notices).toEqual([
        'info|COD-9 merged: applied restart cdwr-cms, restart cdwr-headless-moon (already 2); nothing left for you'
      ]);
    });

    it('leaves a waiting entry pending without a notice', () => {
      const r = list([a, b], { [a.spec]: 'wait', [b.spec]: 'applied x' });
      expect(r.out.apply.items.map((i) => i.status)).toEqual([
        'pending',
        'pending'
      ]);
      expect(r.out.apply.done).toBe(false);
      expect(r.ticks).toEqual([]);
      expect(r.notices).toEqual([]);
    });

    it('runs nothing more when watch.json is not saved', () => {
      const r = list(
        [a, b],
        { [a.spec]: 'applied x', [b.spec]: 'applied y' },
        { saveRc: 1 }
      );
      expect(r.items).toEqual([a.spec]);
      expect(r.ticks).toEqual([]);
      expect(r.out.apply.items.map((i) => i.status)).toEqual([
        'applied',
        'pending'
      ]);
      expect(r.notices).toEqual([]);
    });

    it('keeps a tick Linear did not take for the next run, and tells once', () => {
      const first = list([a], { [a.spec]: 'applied x' }, { tickRc: 1 });
      expect(first.out.apply.items[0]).toMatchObject({
        status: 'applied',
        ticked: false
      });
      expect(first.out.apply.told).toBe(true);
      expect(first.notices).toHaveLength(1);

      for (const name of ['tick.calls', 'item.calls', 'notices']) {
        rmSync(join(home, name));
      }
      const again = list(first.out.apply.items, {}, { apply: first.out.apply });
      expect(again.items).toEqual([]);
      expect(again.ticks).toEqual(['c1 restart cdwr-cms x true']);
      expect(again.out.apply.items[0]?.ticked).toBe(true);
      expect(again.notices).toEqual([]);
    });

    it('keeps what applied before a wait', () => {
      const r = list([a, b], { [a.spec]: 'applied x', [b.spec]: 'wait' });
      expect(r.out.apply.items.map((i) => i.status)).toEqual([
        'applied',
        'pending'
      ]);
      expect(r.out.apply.done).toBe(false);
      expect(r.ticks).toHaveLength(1);
      expect(r.notices).toEqual([]);
    });
  });
});

// desk_pr_act reports GitHub's own words for a refused merge; desk_pr_check reads main's rules
describe('desk_pr_act and desk_pr_check', () => {
  requireTools('jq');
  const dir = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'desk-pr-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const sh = (lines: string[]) =>
    spawnSync('zsh', ['-c', lines.join('\n')], { encoding: 'utf8' });

  const act = (ghBody: string) =>
    sh([
      'ENQUEUE=q',
      'gh_identity() { return 0; }',
      `gh() { cat <<'EOF'\n${ghBody}\nEOF\n return 1; }`,
      DESK_PR_ACT,
      'desk_pr_act merge 5 PR_1 abc',
      'print -r -- "rc=$?"'
    ]);

  it('prints the message of a GraphQL error body, cut to 160', () => {
    const message = `Pull request is not mergeable: ${'x'.repeat(300)}`;
    const body = JSON.stringify({
      data: { enqueuePullRequest: null },
      errors: [{ type: 'UNPROCESSABLE', message }]
    });
    const r = act(`gh: something went wrong\n${body}`);
    expect(r.stdout).toBe(`${message.slice(0, 160)}\nrc=1\n`);
  });

  it('keeps the first line when the output carries no error body', () => {
    const r = act('gh: HTTP 502\nsecond line');
    expect(r.stdout).toBe('gh: HTTP 502\nrc=1\n');
  });

  const check = (ghStub: string) => {
    writeFileSync(
      join(root, 'watch.json'),
      JSON.stringify({ 'COD-5': { pr: 7 } })
    );
    return sh([
      `HOME_DIR="${root}"; PR_QUERY=q; WATCH_DIR="${dir}"`,
      'gh_identity() { return 0; }',
      `watch() { jq -L "${dir}" "$@"; }`,
      'watch_err() { :; }',
      ghStub,
      DESK_PR_CHECK,
      'desk_pr_check merge COD-5 7'
    ]);
  };
  const node = JSON.stringify({
    id: 'PR_node',
    headRefOid: 'abc123',
    state: 'OPEN',
    isDraft: false,
    mergeable: 'MERGEABLE',
    mergeQueueEntry: null,
    files: { nodes: [{ path: 'a/x.sh' }] },
    commits: {
      nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }]
    },
    reviewThreads: { nodes: [] }
  });

  it("refuses a merge when main's branch rules can't be read", () => {
    const r = check(
      `gh() { [[ "$1 $2" == "api graphql" ]] && { print -r -- '${node}'; return 0; }; return 1; }`
    );
    expect(r.stdout.trim()).toBe("main's branch rules were not read");
  });

  it('lets a merge through when the rules are read and name no match', () => {
    const r = check(
      `gh() { if [[ "$1 $2" == "api graphql" ]]; then print -r -- '${node}'; else print -r -- '[]'; fi; }`
    );
    expect(r.stdout.trim()).toBe('ok PR_node abc123');
  });
});

// The scheduler's verdict on a desk restart or gate command, from the dry run's envelope;
// desk_platform_check prints it
describe('watch.jq platform_verdict', () => {
  requireTools('jq');
  const dir = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  const verdict = (
    kind: string,
    args: Record<string, unknown>,
    envelope: Record<string, unknown>
  ) =>
    execFileSync(
      'jq',
      [
        '-L',
        dir,
        '-r',
        '--arg',
        'kind',
        kind,
        '--argjson',
        'args',
        JSON.stringify(args),
        'include "watch"; platform_verdict($kind; $args)'
      ],
      { input: JSON.stringify(envelope), encoding: 'utf8' }
    ).trim();
  const envelope = (json: unknown, over: Record<string, unknown> = {}) => ({
    ok: true,
    dryRun: true,
    plan: { steps: [], json },
    ...over
  });
  const SHA = 'abc1234def5678';
  const machine = (sha: string | null = SHA) => ({
    id: 'm1',
    state: 'started',
    sha
  });
  const restartState = (over: Record<string, unknown> = {}) => ({
    app: 'cdwr-cms-acme',
    environment: 'production',
    machines: [machine()],
    ...over
  });
  const restartArgs = (sha: string | null = 'abc1234') => ({
    tenant: 'acme',
    app: 'cdwr-cms-acme',
    sha
  });

  describe('restart', () => {
    it('lets a restart through when the sha holds', () => {
      expect(verdict('restart', restartArgs(), envelope(restartState()))).toBe(
        'ok'
      );
    });

    it('refuses a sha that has moved on', () => {
      expect(
        verdict('restart', restartArgs('1111111'), envelope(restartState()))
      ).toBe('cdwr-cms-acme runs abc1234 now, not 1111111');
    });

    it('lets a restart through when the desk showed no sha', () => {
      expect(
        verdict('restart', restartArgs(null), envelope(restartState()))
      ).toBe('ok');
    });

    it('lets a restart through when a machine has no sha', () => {
      expect(
        verdict(
          'restart',
          restartArgs(),
          envelope(restartState({ machines: [machine(null)] }))
        )
      ).toBe('ok');
    });

    it('refuses an app without machines', () => {
      expect(
        verdict(
          'restart',
          restartArgs(),
          envelope(restartState({ machines: [] }))
        )
      ).toBe('cdwr-cms-acme has no machines');
    });

    it('refuses a dry run that read another app', () => {
      expect(
        verdict(
          'restart',
          restartArgs(),
          envelope(restartState({ app: 'cdwr-cms-other' }))
        )
      ).toBe('the dry run read cdwr-cms-other, not cdwr-cms-acme');
    });

    it('refuses a target that is not production', () => {
      expect(
        verdict(
          'restart',
          restartArgs(),
          envelope(restartState({ environment: 'preview' }))
        )
      ).toBe('not a production target');
    });

    it('refuses a dry run that failed, with its message', () => {
      expect(
        verdict('restart', restartArgs(), {
          ok: false,
          error: { message: 'Fly refused the token' }
        })
      ).toBe('the dry run failed: Fly refused the token');
    });
  });

  describe('rollback', () => {
    const IMG = 'registry.fly.io/cdwr-cms-acme';
    const rollbackState = (over: Record<string, unknown> = {}) => ({
      ...restartState({
        machines: [{ ...machine(), image: `${IMG}:deployment-2` }]
      }),
      current: { version: 3, image: `${IMG}:deployment-2` },
      previous: { version: 2, image: `${IMG}:deployment-1` },
      rolledBack: false,
      ...over
    });

    it('lets a rollback through when the sha holds', () => {
      expect(
        verdict('rollback', restartArgs(), envelope(rollbackState()))
      ).toBe('ok');
      expect(
        verdict('rollback', restartArgs(null), envelope(rollbackState()))
      ).toBe('ok');
    });

    it('refuses an app that is already rolled back', () => {
      expect(
        verdict(
          'rollback',
          restartArgs(null),
          envelope(rollbackState({ rolledBack: true }))
        )
      ).toBe(
        'cdwr-cms-acme is already rolled back; re-run its newest production deploy to undo it'
      );
    });

    it('refuses when a machine already runs the previous image', () => {
      expect(
        verdict(
          'rollback',
          restartArgs(null),
          envelope(
            rollbackState({
              previous: {
                version: 2,
                image: `${IMG}:deployment-2@sha256:ab`
              }
            })
          )
        )
      ).toBe(`cdwr-cms-acme already runs ${IMG}:deployment-2@sha256:ab`);
    });

    it('refuses a sha the app no longer runs, or no commit at all', () => {
      expect(
        verdict('rollback', restartArgs('1111111'), envelope(rollbackState()))
      ).toBe('cdwr-cms-acme runs abc1234 now, not 1111111');
      expect(
        verdict(
          'rollback',
          restartArgs(),
          envelope(
            rollbackState({ machines: [{ ...machine(null), image: 'x' }] })
          )
        )
      ).toBe('cdwr-cms-acme runs no known commit now, not abc1234');
    });

    it('refuses without machines, a previous release or the right app', () => {
      expect(
        verdict(
          'rollback',
          restartArgs(),
          envelope(rollbackState({ machines: [] }))
        )
      ).toBe('cdwr-cms-acme has no machines');
      expect(
        verdict(
          'rollback',
          restartArgs(),
          envelope(rollbackState({ previous: null }))
        )
      ).toBe('cdwr-cms-acme has no earlier release');
      expect(
        verdict(
          'rollback',
          restartArgs(),
          envelope(rollbackState({ app: 'cdwr-headless-acme' }))
        )
      ).toBe('the dry run read cdwr-headless-acme, not cdwr-cms-acme');
    });
  });

  describe('gate', () => {
    const app = (
      onFly: string,
      inInfisical: boolean,
      name = 'cms'
    ): Record<string, unknown> => ({
      app: name,
      flyApp: `cdwr-${name}-acme`,
      inInfisical,
      onFly
    });
    const gateState = (
      apps: Array<Record<string, unknown>>,
      over: Record<string, unknown> = {}
    ) => ({ tenant: 'acme', environment: 'production', apps, ...over });
    const args = (action: string) => ({ tenant: 'acme', action });

    it('lets a close through on an open site', () => {
      expect(
        verdict(
          'gate',
          args('close'),
          envelope(gateState([app('missing', false)]))
        )
      ).toBe('ok');
    });

    it('refuses a close on a closed site', () => {
      expect(
        verdict('gate', args('close'), envelope(gateState([app('set', true)])))
      ).toBe('already closed');
    });

    it('lets an open through on a closed site', () => {
      expect(
        verdict('gate', args('open'), envelope(gateState([app('set', true)])))
      ).toBe('ok');
    });

    it('refuses an open on an open site', () => {
      expect(
        verdict(
          'gate',
          args('open'),
          envelope(gateState([app('missing', false)]))
        )
      ).toBe('already open');
    });

    it('refuses a tenant with no deployed app', () => {
      expect(
        verdict(
          'gate',
          args('close'),
          envelope(gateState([app('unreachable', false)]))
        )
      ).toBe('acme has no deployed app');
    });

    it('names Infisical when it lists no app', () => {
      expect(verdict('gate', args('open'), envelope(gateState([])))).toBe(
        'Infisical lists no app for acme'
      );
    });

    it('names Fly and its error when it refused', () => {
      expect(
        verdict(
          'gate',
          args('open'),
          envelope(
            gateState([
              { ...app('unreachable', false), flyError: 'Error: unauthorized' }
            ])
          )
        )
      ).toBe('Fly refused cdwr-cms-acme: Error: unauthorized');
    });

    it('counts the other apps Fly refused', () => {
      expect(
        verdict(
          'gate',
          args('open'),
          envelope(
            gateState([
              { ...app('unreachable', false), flyError: 'Error: unauthorized' },
              {
                ...app('unreachable', false, 'headless'),
                flyError: 'Error: unauthorized'
              }
            ])
          )
        )
      ).toBe('Fly refused cdwr-cms-acme: Error: unauthorized (+1 more)');
    });

    it('cuts a long Fly refusal to 160 characters', () => {
      const out = verdict(
        'gate',
        args('open'),
        envelope(
          gateState([
            { ...app('unreachable', false), flyError: 'x'.repeat(160) }
          ])
        )
      );
      expect(out.startsWith('Fly refused cdwr-cms-acme: xxx')).toBe(true);
      expect(out).toHaveLength(160);
      expect(out.endsWith('…')).toBe(true);
    });

    it('lets a gate through when one app is live beside one Fly refused', () => {
      expect(
        verdict(
          'gate',
          args('close'),
          envelope(
            gateState([
              app('missing', false),
              {
                ...app('unreachable', false, 'headless'),
                flyError: 'Error: unauthorized'
              }
            ])
          )
        )
      ).toBe('ok');
    });

    it('refuses a dry run that read another tenant', () => {
      expect(
        verdict(
          'gate',
          args('close'),
          envelope(gateState([app('missing', false)], { tenant: 'other' }))
        )
      ).toBe('the dry run read other, not acme');
    });
  });
});

describe('run.sh devlog session', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh');
  let home: string;

  const day = (daysAgo: number) => {
    const d = new Date(Date.now() - daysAgo * 86_400_000);
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0')
    ].join('-');
  };

  const gate = (env: { days?: string; hour: string }, stamp?: string) => {
    if (stamp) writeFileSync(join(home, 'devlog-ran-on'), `${stamp}\n`);
    return spawnSync(
      'zsh',
      [
        '-c',
        [
          `HOME_DIR="${home}"`,
          `DEVLOG_DAYS="${env.days ?? '7'}"`,
          `SUGGEST_HOUR="${env.hour}"`,
          fn('stamp_age'),
          fn('devlog_gate'),
          'devlog_gate'
        ].join('\n')
      ],
      { encoding: 'utf8' }
    ).stdout.trim();
  };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'devlog-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('is off when the interval is 0 or not a number', () => {
    expect(gate({ days: '0', hour: '0' })).toBe('off');
    expect(gate({ days: 'weekly', hour: '0' })).toBe('off');
  });

  it('is done for the week after a run', () => {
    expect(gate({ hour: '0' }, day(0))).toBe('done, next in 7 day(s)');
  });

  it('is due a week later, once past the hour', () => {
    expect(gate({ hour: '0' }, day(8))).toBe('due');
  });

  it('waits for the hour', () => {
    expect(gate({ hour: '23' })).toMatch(/^(not before 23:00|due)$/);
  });

  describe('devlog_next', () => {
    const next = (env: { days?: string; hour: string }, stamp?: string) => {
      if (stamp) writeFileSync(join(home, 'devlog-ran-on'), `${stamp}\n`);
      const out = spawnSync(
        'zsh',
        [
          '-c',
          [
            `HOME_DIR="${home}"`,
            `DEVLOG_DAYS="${env.days ?? '7'}"`,
            `SUGGEST_HOUR="${env.hour}"`,
            fn('stamp_age'),
            fn('devlog_gate'),
            fn('devlog_next'),
            'devlog_next'
          ].join('\n')
        ],
        { encoding: 'utf8' }
      ).stdout.trim();
      return JSON.parse(out) as Record<string, unknown>;
    };

    it('is off without a date when the interval is 0', () => {
      expect(next({ days: '0', hour: '9' })).toEqual({
        state: 'off',
        next: null,
        hour: 9,
        text: 'off'
      });
    });

    it('is done with the stamp date plus the interval', () => {
      expect(next({ hour: '0' }, day(1))).toMatchObject({
        state: 'done',
        next: day(-6),
        hour: 0
      });
    });

    it('is due today past the hour', () => {
      expect(next({ hour: '0' }, day(8))).toEqual({
        state: 'due',
        next: day(0),
        hour: 0,
        text: 'due'
      });
    });

    it('is early today before the hour', () => {
      const out = next({ hour: '24' });
      expect(out).toEqual({
        state: 'early',
        next: day(0),
        hour: 24,
        text: 'not before 24:00'
      });
    });
  });

  describe('the claude call', () => {
    const run = fn('devlog_run');
    const allowed = run.slice(
      run.indexOf('--allowedTools'),
      run.indexOf(') > "$result"')
    );

    it('is read-only on Linear and Sentry, with no raw gh api', () => {
      expect(run).not.toBe('');
      expect(allowed).toContain('"$L"__get_issue');
      expect(allowed).not.toContain('save_');
      expect(allowed).not.toMatch(/Sentry/i);
      expect(allowed).not.toContain('gh api');
      expect(allowed).not.toContain('mcp__claude_ai_Claude_Docs');
    });

    it('reaches the cms only through devlog.sh', () => {
      const bash = allowed.match(/"Bash\([^"]*\)"/g) ?? [];
      expect(bash).toEqual(
        expect.arrayContaining([
          '"Bash(tools/cdwr/agent-queue/devlog.sh covered*)"',
          '"Bash(tools/cdwr/agent-queue/devlog.sh draft *)"'
        ])
      );
      expect(allowed).not.toContain('cdwr.mjs devlog');
    });

    it('writes only under devlog-drafts', () => {
      const writes = allowed.match(/"(?:Write|Edit)\([^"]*\)"/g) ?? [];
      expect(writes).toEqual([
        '"Write(/$HOME_DIR/devlog-drafts/**)"',
        '"Edit(/$HOME_DIR/devlog-drafts/**)"'
      ]);
    });
  });

  it('runs only from the idle block, after the suggest gate', () => {
    expect(SCRIPT.match(/\bdevlog_run\b/g)).toHaveLength(2);
    const idle = SCRIPT.slice(SCRIPT.indexOf('if [[ -z "$ready" ]]; then'));
    // Only when the review leaves the tick
    expect(idle).toContain(
      'elif [[ "$(devlog_gate)" == due ]]; then devlog_run; fi ;;'
    );
    expect(idle.indexOf('suggest_gate')).toBeLessThan(
      idle.indexOf('devlog_gate')
    );
  });

  it('runs a requested review before the suggestion gate is read', () => {
    const idle = SCRIPT.slice(SCRIPT.indexOf('if [[ -z "$ready" ]]; then'));
    const requested = idle.indexOf(
      'if [[ -e "$HOME_DIR/review-requested" ]]; then review_run; exit 0; fi'
    );
    expect(requested).toBeGreaterThan(-1);
    expect(requested).toBeLessThan(idle.indexOf('case "$gate" in'));
    // After --check, which only reports
    expect(requested).toBeGreaterThan(idle.indexOf('if $check;'));
  });

  it('reports the gate on --check, idle or not', () => {
    expect(
      SCRIPT.match(/print -r -- "devlog: \$\(devlog_gate\)"/g)
    ).toHaveLength(2);
  });
});

describe('run.sh triage session', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;

  const iso = (minutesAgo: number) =>
    new Date(Date.now() - minutesAgo * 60_000).toISOString();
  const told = (minutesAgo: number) => ({ at: iso(minutesAgo), sent: true });
  const read = (name: string) => readFileSync(join(home, name), 'utf8');

  const gate = (files: Record<string, string> = {}) => {
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(home, name), content);
    }
    return spawnSync(
      'zsh',
      [
        '-c',
        [`HOME_DIR="${home}"`, fn('triage_gate'), 'triage_gate'].join('\n')
      ],
      { encoding: 'utf8' }
    ).stdout.trim();
  };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'triage-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  describe('the gate', () => {
    it('has none new without the alerts file or a new-issue key', () => {
      expect(gate()).toBe('none new');
      expect(
        gate({
          'platform-alerts.json': JSON.stringify({ 'a:down:cdwr-cms': told(5) })
        })
      ).toBe('none new');
    });

    it('is due with the new issues oldest first, per-row keys folded in', () => {
      const alerts = {
        'new-issue:CMS-3': told(10),
        'a:new-issue:CMS-2': told(30),
        'b:new-issue:CMS-2': told(20),
        'a:down:cdwr-cms': told(5)
      };
      expect(gate({ 'platform-alerts.json': JSON.stringify(alerts) })).toBe(
        'due CMS-2,CMS-3'
      );
    });

    it('leaves out an issue sentry-triage.json names, whatever its verdict', () => {
      const alerts = {
        'new-issue:CMS-2': told(30),
        'new-issue:CMS-3': told(10)
      };
      expect(
        gate({
          'platform-alerts.json': JSON.stringify(alerts),
          'sentry-triage.json': JSON.stringify({
            'CMS-2': { at: iso(20), verdict: 'tried', attempts: 1 }
          })
        })
      ).toBe('due CMS-3');
    });

    it('is due again for a retry and for a legacy tried with no attempts, not for a gave-up or a counted tried, one at a time', () => {
      const alerts = Object.fromEntries(
        [1, 2, 3, 4, 5].map((n) => [`new-issue:CMS-${n}`, told(60 - n)])
      );
      expect(
        gate({
          'platform-alerts.json': JSON.stringify(alerts),
          'sentry-triage.json': JSON.stringify({
            'CMS-1': { at: iso(50), verdict: 'retry', attempts: 1 },
            'CMS-2': { at: iso(50), verdict: 'tried' },
            'CMS-3': { at: iso(50), verdict: 'gave-up', attempts: 3 },
            'CMS-4': { at: iso(50), verdict: 'tried', attempts: 2 },
            'CMS-5': { at: iso(50), verdict: 'bug', ticket: 'COD-9' }
          })
        })
      ).toBe('due CMS-1');
      expect(
        gate({
          'platform-alerts.json': JSON.stringify(alerts),
          'sentry-triage.json': JSON.stringify({
            'CMS-1': { at: iso(50), verdict: 'gave-up', attempts: 3 },
            'CMS-2': { at: iso(40), verdict: 'tried' },
            'CMS-3': { at: iso(50), verdict: 'gave-up', attempts: 3 },
            'CMS-4': { at: iso(50), verdict: 'tried', attempts: 2 },
            'CMS-5': { at: iso(50), verdict: 'bug', ticket: 'COD-9' }
          })
        })
      ).toBe('due CMS-2');
    });

    it('is due for a retry whose alert key is gone, with no alerts file at all', () => {
      expect(
        gate({
          'sentry-triage.json': JSON.stringify({
            'CMS-7': { at: iso(90), verdict: 'retry', attempts: 1 }
          })
        })
      ).toBe('due CMS-7');
    });

    it('is due for a crashed tried an hour old with attempts left, not a fresh one or a third attempt', () => {
      const triaged = (at: number, attempts: number) =>
        JSON.stringify({
          'CMS-7': { at: iso(at), verdict: 'tried', attempts }
        });
      expect(gate({ 'sentry-triage.json': triaged(90, 2) })).toBe('due CMS-7');
      expect(gate({ 'sentry-triage.json': triaged(30, 1) })).toBe('none new');
      expect(gate({ 'sentry-triage.json': triaged(90, 3) })).toBe('none new');
    });

    it('runs a retry alone, the oldest, ahead of new issues', () => {
      expect(
        gate({
          'platform-alerts.json': JSON.stringify({
            'new-issue:CMS-1': told(300),
            'new-issue:CMS-2': told(200)
          }),
          'sentry-triage.json': JSON.stringify({
            'CMS-8': { at: iso(100), verdict: 'retry', attempts: 1 },
            'CMS-9': { at: iso(120), verdict: 'retry', attempts: 1 }
          })
        })
      ).toBe('due CMS-9');
    });

    it('still holds the hour for a retry', () => {
      const now = Math.floor(Date.now() / 1000);
      expect(
        gate({
          'platform-alerts.json': JSON.stringify({
            'new-issue:CMS-2': told(30)
          }),
          'sentry-triage.json': JSON.stringify({
            'CMS-2': { at: iso(20), verdict: 'retry', attempts: 1 }
          }),
          'triage-ran-at': `${now - 600}\n`
        })
      ).toBe('held, 1 new, ran 10 min ago');
    });

    it('takes at most 5 issues a run', () => {
      const alerts = Object.fromEntries(
        [1, 2, 3, 4, 5, 6, 7].map((n) => [`new-issue:CMS-${n}`, told(60 - n)])
      );
      expect(gate({ 'platform-alerts.json': JSON.stringify(alerts) })).toBe(
        'due CMS-1,CMS-2,CMS-3,CMS-4,CMS-5'
      );
    });

    it('holds for an hour after a run, then is due', () => {
      const files = {
        'platform-alerts.json': JSON.stringify({ 'new-issue:CMS-2': told(5) })
      };
      const now = Math.floor(Date.now() / 1000);
      expect(gate({ ...files, 'triage-ran-at': `${now - 600}\n` })).toBe(
        'held, 1 new, ran 10 min ago'
      );
      expect(gate({ ...files, 'triage-ran-at': `${now - 3700}\n` })).toBe(
        'due CMS-2'
      );
    });

    it('runs nothing when a state file does not parse', () => {
      const alerts = JSON.stringify({ 'new-issue:CMS-2': told(5) });
      expect(
        gate({ 'platform-alerts.json': alerts, 'sentry-triage.json': '{' })
      ).toBe('unavailable, a state file did not parse');
      expect(
        gate({ 'platform-alerts.json': alerts, 'sentry-triage.json': '[]' })
      ).toBe('unavailable, a state file did not parse');
    });

    it('takes only a short id of its own characters', () => {
      expect(
        gate({
          'platform-alerts.json': JSON.stringify({
            'new-issue:CMS-2 $(id)': told(5),
            'new-issue:cms-2': told(5)
          })
        })
      ).toBe('none new');
    });
  });

  describe('the run', () => {
    // claude is a script that keeps its arguments and the state file it saw, then prints the result;
    // cdwr is a node script that answers for the ids it is not told to fail
    const triage = (
      result: string,
      outcome = 'ok',
      state?: object,
      // a shell line the session runs before it answers
      during = '',
      fetch: {
        ids?: string;
        fail?: string[];
        // what the command says an issue failed with, by id; 404 otherwise
        errors?: Record<string, string>;
        crash?: boolean;
        usage?: boolean;
        hang?: boolean;
      } = {}
    ) => {
      if (state) {
        writeFileSync(join(home, 'sentry-triage.json'), JSON.stringify(state));
      }
      writeFileSync(join(home, 'result.json'), result);
      mkdirSync(join(home, 'tools/cdwr/bin'), { recursive: true });
      writeFileSync(
        join(home, 'tools/cdwr/bin/cdwr.mjs'),
        [
          "import { writeFileSync } from 'node:fs';",
          'const a = process.argv;',
          'const val = (f) => a[a.indexOf(f) + 1];',
          `writeFileSync("${home}/fetch-env", [process.env.PLATFORM_SENTRY_AUTH_TOKEN, process.env.PLATFORM_SENTRY_ORG, a.slice(2).join(' ')].join('|'));`,
          `if (${fetch.hang === true}) setTimeout(() => {}, 60000);`,
          `if (${fetch.usage === true}) { console.log(JSON.stringify({ ok: false, error: { message: 'PLATFORM_SENTRY_AUTH_TOKEN not set' } })); process.exit(2); }`,
          `if (${fetch.crash === true}) { console.error('token tok leaked'); process.exit(1); }`,
          `const errors = ${JSON.stringify(fetch.errors ?? {})};`,
          `const fail = ${JSON.stringify(fetch.fail ?? [])};`,
          "const ids = val('--ids').split(',');",
          'const issues = Object.fromEntries(ids.map((id) => [id, fail.includes(id) ? { ok: false, error: errors[id] ?? "Sentry answered 404" } : { ok: true }]));',
          "writeFileSync(val('--out'), JSON.stringify({ issues }));",
          "console.log(JSON.stringify({ ok: true, command: 'agent sentry-issues', result: { written: val('--out'), ok: ids.filter((id) => !fail.includes(id)), failed: fail.filter((id) => ids.includes(id)) } }));"
        ].join('\n')
      );
      writeFileSync(
        join(home, 'claude'),
        [
          '#!/bin/sh',
          `printf '%s\\n' "$@" > "${home}/args"`,
          `cp "${home}/sentry-triage.json" "${home}/seen"`,
          during,
          `cat "${home}/result.json"`
        ].join('\n')
      );
      chmodSync(join(home, 'claude'), 0o755);
      spawnSync(
        'zsh',
        [
          '-c',
          [
            'set -euo pipefail',
            `HOME_DIR="${home}" REPO="${home}" LOGS="${home}" TRIAGE_BUDGET_USD=2 L=mcp__linear AGENT_QUEUE_TRIAGE_FETCH_DEADLINE=1`,
            'PLATFORM_SENTRY_AUTH_TOKEN=tok PLATFORM_SENTRY_ORG=cdwr',
            `claude_env=(env) claude_launch=("${home}/claude") LINEAR_MCP_ARGS=()`,
            'linear_ok() { return 0; }',
            'to_main() { :; }',
            `note() { print -r -- "note $*" >> "${home}/out"; }`,
            `record() { print -r -- "record $*" >> "${home}/out"; }`,
            `notice() { print -r -- "notice $*" >> "${home}/out"; }`,
            `run_outcome() { outcome=${outcome}; spent=""; }`,
            fn('triage_save'),
            fn('triage_unstamp'),
            fn('triage_fetch'),
            fn('triage_miss'),
            fn('triage_run'),
            `triage_run ${fetch.ids ?? 'CMS-2,CMS-3'}`
          ].join('\n')
        ],
        { encoding: 'utf8' }
      );
      return existsSync(join(home, 'out')) ? read('out') : '';
    };
    const state = (): Record<
      string,
      {
        at: string;
        verdict: string;
        ticket?: string;
        attempts?: number;
        note?: string;
      }
    > => JSON.parse(read('sentry-triage.json'));

    it('stamps the hour and each issue as tried before the launch', () => {
      triage(JSON.stringify({ result: 'nothing' }));
      expect(read('triage-ran-at').trim()).toMatch(/^\d+$/);
      const seen = JSON.parse(read('seen'));
      expect(Object.keys(seen)).toEqual(['CMS-2', 'CMS-3']);
      expect(seen['CMS-2']).toMatchObject({ verdict: 'tried', attempts: 1 });
      expect(read('args')).toContain(
        `/triage-sentry keys=CMS-2,CMS-3 file=${home}/triage-in/issues.json\n`
      );
    });

    it('reads Sentry before the launch, with the credentials on that command only', () => {
      triage(JSON.stringify({ result: 'nothing' }));
      expect(read('fetch-env')).toBe(
        'tok|cdwr|agent sentry-issues --ids CMS-2,CMS-3 --out ' +
          `${home}/triage-in/issues.json --json`
      );
      expect(read('args')).not.toMatch(/\btok\b/);
    });

    it('counts one more attempt for each issue it is given, a legacy tried as one already made', () => {
      triage(JSON.stringify({ result: 'nothing' }), 'ok', {
        'CMS-2': { at: iso(90), verdict: 'retry', attempts: 1 },
        'CMS-3': { at: iso(90), verdict: 'tried' }
      });
      const seen = JSON.parse(read('seen'));
      expect(seen['CMS-2'].attempts).toBe(2);
      expect(seen['CMS-3'].attempts).toBe(2);
      expect(state()['CMS-2']).toMatchObject({
        verdict: 'retry',
        attempts: 2
      });
    });

    it('gives up on the third attempt without a verdict, with one notice', () => {
      const out = triage(JSON.stringify({ result: 'nothing' }), 'ok', {
        'CMS-2': { at: iso(90), verdict: 'retry', attempts: 2 }
      });
      expect(state()['CMS-2']).toMatchObject({
        verdict: 'gave-up',
        attempts: 3,
        note: expect.stringContaining('no verdict')
      });
      expect(state()['CMS-3']).toMatchObject({
        verdict: 'retry',
        attempts: 1
      });
      expect(out.match(/^notice /gm)).toHaveLength(1);
      expect(out).toMatch(
        /^notice action triage Sentry triage gave up on CMS-2 after 3 attempts: the session gave no verdict/m
      );
      expect(out).toMatch(/^record warn {2}triage: gave up on CMS-2/m);
    });

    it('keeps a verdict from the third attempt, with no gave-up', () => {
      const out = triage(
        JSON.stringify({ result: 'TRIAGED CMS-2 bug COD-930' }),
        'ok',
        { 'CMS-2': { at: iso(90), verdict: 'retry', attempts: 2 } }
      );
      expect(state()['CMS-2']).toMatchObject({
        verdict: 'bug',
        ticket: 'COD-930',
        attempts: 3
      });
      expect(out).not.toContain('gave up');
    });

    it('does not give an issue it could not read to the session, and counts the attempt', () => {
      const out = triage(
        JSON.stringify({ result: 'TRIAGED CMS-2 bug COD-930' }),
        'ok',
        undefined,
        '',
        { fail: ['CMS-3'] }
      );
      expect(read('args')).toContain(
        `/triage-sentry keys=CMS-2 file=${home}/triage-in/issues.json\n`
      );
      expect(Object.keys(JSON.parse(read('seen')))).toEqual(['CMS-2', 'CMS-3']);
      expect(state()['CMS-3']).toMatchObject({
        verdict: 'retry',
        attempts: 1
      });
      expect(state()['CMS-2'].verdict).toBe('bug');
      expect(out).not.toContain('notice action');
    });

    it('gives up on an issue it could not read three times, naming the status', () => {
      const out = triage(
        JSON.stringify({ result: 'TRIAGED CMS-2 bug COD-930' }),
        'ok',
        { 'CMS-3': { at: iso(90), verdict: 'retry', attempts: 2 } },
        '',
        { fail: ['CMS-3'] }
      );
      expect(state()['CMS-3']).toMatchObject({
        verdict: 'gave-up',
        note: 'Sentry answered 404'
      });
      expect(out).toMatch(
        /^notice action triage Sentry triage gave up on CMS-3 after 3 attempts: Sentry answered 404$/m
      );
    });

    it('launches nothing when no issue could be read', () => {
      const out = triage(JSON.stringify({ result: '' }), 'ok', undefined, '', {
        fail: ['CMS-2', 'CMS-3']
      });
      expect(existsSync(join(home, 'args'))).toBe(false);
      expect(Object.values(state()).map((e) => e.verdict)).toEqual([
        'retry',
        'retry'
      ]);
      expect(existsSync(join(home, 'triage-ran-at'))).toBe(true);
      expect(out).toMatch(/^record warn {2}triage: nothing read from Sentry/m);
    });

    it('charges only the issue that answered 404 when the rest were read', () => {
      triage(JSON.stringify({ result: 'nothing' }), 'ok', undefined, '', {
        fail: ['CMS-3']
      });
      expect(state()['CMS-3']).toMatchObject({ verdict: 'retry', attempts: 1 });
    });

    describe('when Sentry could not be read at all', () => {
      const notices = (out: string) => out.match(/^notice /gm) ?? [];
      const cases: Array<[string, Parameters<typeof triage>[4], string]> = [
        [
          'a 401 for every id',
          {
            errors: {
              'CMS-2': 'Sentry answered 401',
              'CMS-3': 'Sentry answered 401'
            },
            fail: ['CMS-2', 'CMS-3']
          },
          'Sentry answered 401'
        ],
        [
          'a 503 for every id',
          {
            errors: {
              'CMS-2': 'Sentry answered 503',
              'CMS-3': 'Sentry answered 503'
            },
            fail: ['CMS-2', 'CMS-3']
          },
          'Sentry answered 503'
        ],
        [
          'a network error',
          {
            errors: {
              'CMS-2': 'Sentry could not be read',
              'CMS-3': 'Sentry could not be read'
            },
            fail: ['CMS-2', 'CMS-3']
          },
          'Sentry could not be read'
        ],
        [
          'a command that crashed',
          { crash: true },
          'the Sentry read command failed (rc 1)'
        ],
        [
          'a usage error',
          { usage: true },
          'PLATFORM_SENTRY_AUTH_TOKEN not set'
        ],
        ['a command that timed out', { hang: true }, 'timed out after 1s']
      ];

      it.each(cases)(
        'charges no attempt after %s, and says so once',
        (_n, fetch, reason) => {
          const out = triage(
            JSON.stringify({ result: '' }),
            'ok',
            {
              'CMS-2': { at: iso(90), verdict: 'retry', attempts: 2 }
            },
            '',
            fetch
          );
          expect(existsSync(join(home, 'args'))).toBe(false);
          // A retry goes back to what it was, a new issue is forgotten
          expect(state()).toEqual({
            'CMS-2': { at: expect.any(String), verdict: 'retry', attempts: 2 }
          });
          // The hour stays stamped
          expect(existsSync(join(home, 'triage-ran-at'))).toBe(true);
          expect(out).toMatch(
            new RegExp(
              `^record warn {2}triage: could not read Sentry for CMS-2,CMS-3: ${reason.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
              'm'
            )
          );
          expect(notices(out)).toHaveLength(1);
          expect(out).toContain(
            `notice action triage Sentry triage could not read Sentry: ${reason}`
          );
          expect(out).not.toContain('tok');
          expect(read('triage-fetch-failed').trim()).toBe(reason);
        }
      );

      it('sends no second notice for the same failure, and clears the stamp after a read', () => {
        const fetch = { crash: true };
        triage(JSON.stringify({ result: '' }), 'ok', undefined, '', fetch);
        rmSync(join(home, 'out'));
        const again = triage(
          JSON.stringify({ result: '' }),
          'ok',
          undefined,
          '',
          fetch
        );
        expect(notices(again)).toHaveLength(0);
        expect(again).toMatch(/^record warn {2}triage: could not read Sentry/m);
        expect(existsSync(join(home, 'triage-fetch-failed'))).toBe(true);
        // A different reason is news
        rmSync(join(home, 'out'));
        const other = triage(
          JSON.stringify({ result: '' }),
          'ok',
          undefined,
          '',
          { usage: true }
        );
        expect(notices(other)).toHaveLength(1);
        triage(JSON.stringify({ result: 'nothing' }));
        expect(existsSync(join(home, 'triage-fetch-failed'))).toBe(false);
      });

      it('charges the attempt when the ids failed one by one, a 404 among them', () => {
        triage(JSON.stringify({ result: '' }), 'ok', undefined, '', {
          fail: ['CMS-2', 'CMS-3'],
          errors: { 'CMS-2': 'Sentry answered 503' }
        });
        expect(
          Object.values(state()).map((e) => [e.verdict, e.attempts])
        ).toEqual([
          ['retry', 1],
          ['retry', 1]
        ]);
        expect(existsSync(join(home, 'triage-fetch-failed'))).toBe(false);
      });
    });

    it('reads a verdict and ticket per issue it was given, nothing else', () => {
      const out = triage(
        JSON.stringify({
          result: [
            'Both read.',
            '  TRIAGED CMS-2 transient COD-930',
            'TRIAGED CMS-9 bug COD-931',
            'TRIAGED CMS-2 bug COD-932'
          ].join('\n')
        })
      );
      const next = state();
      expect(next['CMS-2']).toMatchObject({
        verdict: 'transient',
        ticket: 'COD-930'
      });
      expect(next['CMS-2'].at).toEqual(expect.any(String));
      // Given but without a line: back for another attempt
      expect(next['CMS-3']).toMatchObject({ verdict: 'retry', attempts: 1 });
      expect(next['CMS-9']).toBeUndefined();
      expect(out).toContain(
        'record triaged  triage: CMS-2 transient COD-930; untriaged CMS-3'
      );
      expect(out).toContain(
        'notice info triage Sentry triage: CMS-2 transient COD-930. Not triaged: CMS-3'
      );
    });

    it('counts a verdict it could not write as untriaged, and says so', () => {
      const out = triage(
        JSON.stringify({ result: 'TRIAGED CMS-2 bug COD-930' }),
        'ok',
        undefined,
        `printf '{' > "${home}/sentry-triage.json"`
      );
      expect(out).toMatch(
        /^record warn {2}triage: CMS-2 bug COD-930 not written to sentry-triage.json$/m
      );
      expect(out).toMatch(
        /^record warn {2}triage: no verdict for CMS-2,CMS-3/m
      );
      expect(out).not.toContain('notice ');
    });

    it('records a warn when no issue has a verdict', () => {
      const out = triage(JSON.stringify({ result: 'nothing' }));
      expect(out).toMatch(
        /^record warn {2}triage: no verdict for CMS-2,CMS-3/m
      );
      expect(out).not.toContain('notice ');
    });

    it('gives the stamps back on a session limit, keeping earlier verdicts', () => {
      triage(JSON.stringify({ result: '' }), 'limited', {
        'CMS-1': { at: iso(90), verdict: 'bug', ticket: 'COD-9' }
      });
      expect(existsSync(join(home, 'triage-ran-at'))).toBe(false);
      expect(state()).toEqual({
        'CMS-1': { at: expect.any(String), verdict: 'bug', ticket: 'COD-9' }
      });
    });

    it('takes the attempts back on a session limit, to what they were before the run', () => {
      triage(JSON.stringify({ result: '' }), 'limited', {
        'CMS-2': { at: iso(90), verdict: 'retry', attempts: 2 },
        'CMS-3': { at: iso(90), verdict: 'tried' }
      });
      expect(state()['CMS-2']).toMatchObject({
        verdict: 'retry',
        attempts: 2
      });
      // A legacy tried is a retry that has made its one attempt
      expect(state()['CMS-3']).toMatchObject({
        verdict: 'retry',
        attempts: 1
      });
    });

    it('takes the attempts back on a limit for the issues that could not be read too', () => {
      triage(
        JSON.stringify({ result: 'TRIAGED CMS-2 bug COD-930' }),
        'limited',
        {
          'CMS-3': { at: iso(90), verdict: 'retry', attempts: 2 },
          'CMS-4': { at: iso(90), verdict: 'retry', attempts: 1 }
        },
        '',
        { ids: 'CMS-2,CMS-3,CMS-4', fail: ['CMS-3', 'CMS-4'] }
      );
      expect(state()['CMS-2']).toMatchObject({
        verdict: 'bug',
        ticket: 'COD-930'
      });
      expect(state()['CMS-3']).toMatchObject({ verdict: 'retry', attempts: 2 });
      expect(state()['CMS-4']).toMatchObject({ verdict: 'retry', attempts: 1 });
    });

    it('sends the issues back for another attempt after a failure or a cap', () => {
      for (const outcome of ['failed', 'cap']) {
        triage(JSON.stringify({ result: '' }), outcome, {});
        expect(
          Object.values(state()).map((e) => [e.verdict, e.attempts])
        ).toEqual([
          ['retry', 1],
          ['retry', 1]
        ]);
        expect(existsSync(join(home, 'triage-ran-at'))).toBe(true);
      }
    });

    it('keeps the verdicts a stopped run printed, and gives back only the rest on a limit', () => {
      const result = JSON.stringify({ result: 'TRIAGED CMS-2 bug COD-930' });
      const out = triage(result, 'failed');
      expect(state()['CMS-2']).toMatchObject({
        verdict: 'bug',
        ticket: 'COD-930'
      });
      expect(state()['CMS-3']).toMatchObject({ verdict: 'retry' });
      expect(out).not.toMatch(/^(record|notice) /m);

      rmSync(join(home, 'sentry-triage.json'));
      triage(result, 'limited');
      expect(Object.keys(state())).toEqual(['CMS-2']);
      expect(state()['CMS-2'].verdict).toBe('bug');
    });
  });

  describe('the claude call', () => {
    const run = fn('triage_run');
    const allowed = run.slice(
      run.indexOf('--allowedTools'),
      run.indexOf(') > "$result"')
    );

    it('has no Bash, no writes and no raw Sentry server', () => {
      expect(run).toContain('--tools "Read,Grep,Glob,Skill" \\');
      expect(allowed).not.toContain('Bash(');
      expect(allowed).not.toMatch(/"(?:Write|Edit)\(/);
      expect(run).toContain('--disallowedTools mcp__linear mcp__sentry ');
      expect(run).toContain('"Read(//proc/**)" "Read(//**/tools/cdwr/.env)"');
    });

    it('files and comments on Linear, with no label tool', () => {
      for (const tool of ['list_issues', 'save_issue', 'save_comment']) {
        expect(allowed).toContain(`"$L"__${tool}`);
      }
      expect(allowed).not.toContain('save_issue_label');
    });

    it('has no Sentry tool, the connector denied, and no credentials', () => {
      expect(allowed).not.toMatch(/Sentry|\$S\b|sentry/);
      expect(run).not.toMatch(/\bS=mcp__/);
      expect(run).toContain('mcp__sentry mcp__claude_ai_Sentry ');
      expect(run).not.toContain('PLATFORM_SENTRY');
      expect(fn('triage_fetch')).toContain('PLATFORM_SENTRY_AUTH_TOKEN="${');
    });

    it('denies the secret paths', () => {
      const denied = run.slice(
        run.indexOf('--disallowedTools'),
        run.indexOf('--tools')
      );
      for (const rule of [
        '"Read(**/.env*)"',
        '"Read(//**/.cdwr/*.*)"',
        '"Read(//**/.claude.json)"',
        '"Read(//run/agent/**)"',
        '"Read(/$HOME_DIR/linear.token*)"'
      ]) {
        expect(denied).toContain(rule);
      }
    });
  });

  it('takes the idle tick after a requested review and before the suggestion', () => {
    expect(SCRIPT.match(/\btriage_run\b/g)).toHaveLength(2);
    const idle = SCRIPT.slice(SCRIPT.indexOf('if [[ -z "$ready" ]]; then'));
    const due = idle.indexOf(
      'if [[ "$triage" == due* ]]; then triage_run "${triage#due }"; exit 0; fi'
    );
    expect(due).toBeGreaterThan(
      idle.indexOf(
        'if [[ -e "$HOME_DIR/review-requested" ]]; then review_run; exit 0; fi'
      )
    );
    expect(due).toBeGreaterThan(
      idle.indexOf('limit_at="$(limit_held)"; then note')
    );
    expect(due).toBeLessThan(idle.indexOf('case "$gate" in'));
  });

  it('reports the gate on --check, idle or not', () => {
    expect(
      SCRIPT.match(/print -r -- "triage: \$\(triage_gate\)"/g)
    ).toHaveLength(2);
  });
});

describe('run.sh review session', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;

  const day = (daysAgo: number) => {
    const d = new Date(Date.now() - daysAgo * 86_400_000);
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0')
    ].join('-');
  };

  const gate = (
    env: { days?: string; hour: string },
    files: Record<string, string> = {}
  ) => {
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(home, name), content);
    }
    return spawnSync(
      'zsh',
      [
        '-c',
        [
          `HOME_DIR="${home}"`,
          `REVIEW_DAYS="${env.days ?? '1'}"`,
          `SUGGEST_HOUR="${env.hour}"`,
          fn('stamp_age'),
          fn('review_gate'),
          'review_gate'
        ].join('\n')
      ],
      { encoding: 'utf8' }
    ).stdout.trim();
  };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'review-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  describe('the gate', () => {
    it('is off when the interval is 0 or not a number', () => {
      expect(gate({ days: '0', hour: '0' })).toBe('off');
      expect(gate({ days: 'daily', hour: '0' })).toBe('off');
    });

    it('has run today after a run', () => {
      expect(gate({ hour: '0' }, { 'review-ran-on': `${day(0)}\n` })).toBe(
        'ran today'
      );
    });

    it('waits out a longer interval', () => {
      expect(
        gate({ days: '3', hour: '0' }, { 'review-ran-on': `${day(1)}\n` })
      ).toBe('done, next in 2 day(s)');
    });

    it('waits for the hour', () => {
      expect(gate({ hour: '24' })).toBe('not before 24:00');
    });

    it('is due past the hour, with no stamp or an old one', () => {
      expect(gate({ hour: '0' })).toBe('due');
      expect(gate({ hour: '0' }, { 'review-ran-on': `${day(2)}\n` })).toBe(
        'due'
      );
    });

    it('is requested by a file, whatever the hour, the days or a run today', () => {
      const files = {
        'review-requested': '',
        'review-ran-on': `${day(0)}\n`
      };
      expect(gate({ hour: '24' }, files)).toBe('requested');
      expect(gate({ days: '0', hour: '24' }, files)).toBe('requested');
    });
  });

  describe('the claude call', () => {
    const run = fn('review_run');
    const allowed = run.slice(
      run.indexOf('--allowedTools'),
      run.indexOf(') > "$result"')
    );

    it('is read-only on Linear, with no raw gh api', () => {
      expect(run).not.toBe('');
      expect(allowed).toContain('"$L"__get_issue');
      expect(allowed).not.toContain('save_');
      expect(allowed).not.toContain('gh api');
    });

    it('denies the secret paths', () => {
      const denied = run.slice(
        run.indexOf('--disallowedTools'),
        run.indexOf('--tools')
      );
      for (const rule of [
        '"Read(**/.env*)"',
        '"Read(//**/.cdwr/*.*)"',
        '"Read(//**/.claude.json)"',
        '"Read(//run/agent/**)"',
        '"Read(/$HOME_DIR/linear.token*)"'
      ]) {
        expect(denied).toContain(rule);
      }
    });

    it('writes only the out file and its taste file', () => {
      const writes = allowed.match(/"(?:Write|Edit)\([^"]*\)"/g) ?? [];
      expect(writes).toEqual([
        '"Write(/$out)"',
        '"Edit(/$out)"',
        '"Write(/$MEMORY_DIR/feedback_review_taste.md)"',
        '"Edit(/$MEMORY_DIR/feedback_review_taste.md)"'
      ]);
    });
  });

  // A trusted checkout (COD-798) brings the project's force-push.sh allow rule into every run;
  // the runs that only read and suggest deny it, and a deny wins over an allow
  it.each(['suggest_run', 'devlog_run', 'review_run', 'triage_run'])(
    '%s denies force-push.sh',
    (name) => {
      const run = fn(name);
      const from = run.indexOf('--disallowedTools');
      const denied = run.slice(from, run.indexOf('--tools "', from));
      expect(denied).toContain('"Bash(*force-push.sh*)"');
    }
  );

  it('takes the idle tick after the suggestion and before the devlog', () => {
    expect(SCRIPT.match(/\breview_run\b/g)).toHaveLength(3);
    const idle = SCRIPT.slice(SCRIPT.indexOf('if [[ -z "$ready" ]]; then'));
    expect(idle).toContain('if [[ "$review_state" == due ]]');
    expect(idle.indexOf('suggest_gate')).toBeLessThan(
      idle.indexOf('review_gate')
    );
    expect(idle.indexOf('review_gate')).toBeLessThan(
      idle.indexOf('devlog_gate')
    );
  });

  it('reports the gate on --check, idle or not', () => {
    expect(
      SCRIPT.match(/print -r -- "review: \$\(review_gate\)"/g)
    ).toHaveLength(2);
  });

  it("reports the newest review's own list on --check, idle or not", () => {
    expect(
      SCRIPT.match(/print -r -- "review-own: \$\(review_own_line\)"/g)
    ).toHaveLength(2);
  });

  describe('review_own_line', () => {
    // supabase_select_checked is stubbed: the given rows, or a failed read; `off` unsets telemetry
    const noted = join(mkdtempSync(join(tmpdir(), 'review-own-')), 'noted');
    const line = (rows: string | null, telemetry: 'on' | 'off' = 'on') =>
      spawnSync(
        'zsh',
        [
          '-c',
          [
            `telemetry_on() { [[ ${telemetry} == on ]]; }`,
            `note() { print -r -- "$*" >> ${noted}; }`,
            rows === null
              ? 'supabase_select_checked() { (( $+functions[note] )) && note failed; return 1; }'
              : `supabase_select_checked() { print -r -- '${rows}'; }`,
            fn('review_own_line'),
            'review_own_line'
          ].join('\n')
        ],
        { encoding: 'utf8', env: { PATH: process.env['PATH'] ?? '' } }
      ).stdout.trim();

    it('prints the newest row compact, its list cut to since and count', () => {
      const own = {
        since: '2026-11-20T08:00:00Z',
        until: 'x',
        items: [{ title: 'a' }, { title: 'b' }]
      };
      expect(
        line(JSON.stringify([{ at: '2026-11-21T08:00:00Z', own, extra: 1 }]))
      ).toBe(
        JSON.stringify({
          at: '2026-11-21T08:00:00Z',
          own: { since: '2026-11-20T08:00:00Z', count: 2 }
        })
      );
    });

    it('prints a null own as it is', () => {
      expect(line('[{"at":"2026-11-21T08:00:00Z","own":null}]')).toBe(
        '{"at":"2026-11-21T08:00:00Z","own":null}'
      );
    });

    it('prints none before the first review', () => {
      expect(line('[]')).toBe('none');
    });

    it('prints unread when the read failed, and logs nothing', () => {
      expect(line(null)).toBe('unread');
      expect(existsSync(noted)).toBe(false);
    });

    it('prints off without telemetry', () => {
      expect(line('[]', 'off')).toBe('off');
    });
  });

  describe('a run', () => {
    // review_run over stubs: claude prints the given result, node stands in for review-check
    const review = (opts: {
      result?: string;
      check?: 'pass' | 'fail';
      store?: 'pass' | 'fail';
      limited?: boolean;
      // What the session leaves at the out file: a plain file unless told
      out?: 'plain' | 'symlink' | 'missing';
      files?: Record<string, string>;
    }) => {
      const t = (name: string) => join(home, `t-${name}`);
      const out = {
        plain: `print -r -- '{}' > "$HOME_DIR/review-out/review-out.json"; `,
        symlink: `ln -s /etc/hostname "$HOME_DIR/review-out/review-out.json"; `,
        missing: ''
      }[opts.out ?? 'plain'];
      for (const [name, content] of Object.entries(opts.files ?? {})) {
        writeFileSync(join(home, name), content);
      }
      mkdirSync(join(home, 'logs'), { recursive: true });
      // The plan's session limit: an error result and exit 1, with no apostrophe for the quoting
      const result = JSON.stringify(
        opts.limited
          ? {
              is_error: true,
              api_error: 'usage_limit_reached',
              result: 'Session limit reached · resets 7:10am (UTC)',
              total_cost_usd: 0,
              num_turns: 1
            }
          : {
              result: opts.result ?? 'Done.\nREVIEWED 4 actions',
              total_cost_usd: 1.2,
              num_turns: 7
            }
      );
      const script = [
        `source "${fileURLToPath(new URL('../../../agent-queue/lib.sh', import.meta.url))}"`,
        `HOME_DIR="${home}"; REPO="${home}"; LOGS="${home}/logs"; MEMORY_DIR=""`,
        'REVIEW_BUDGET_USD=5; L=linear; claude_env=(runenv); LINEAR_MCP_ARGS=()',
        // Stands in for env: drops the NAME=value word and calls the claude stub
        'runenv() { shift; "$@"; }',
        `queue_view='{"tree":[]}'`,
        'linear_ok() { return 0; }',
        'to_main() { :; }',
        'gh_identity_or_note() { :; }',
        'telemetry_host() { print nuc; }',
        `note() { print -r -- "$*" >> "${t('note')}"; }`,
        `record() { print -r -- "$*" >> "${t('record')}"; }`,
        `notice() { print -r -- "$1|$3" >> "${t('notice')}"; }`,
        `claude() { ${out}print -r -- '${result}'; ${opts.limited ? 'return 1' : 'return 0'}; }`,
        `supabase_select() { print -r -- "$*" >> "${t('select')}"; case "$1" in
          review_dismissals) print -r -- '[{"finding_id":"a:COD-1:0123abcd","at":"2026-11-01T08:00:00Z","note":"fine"},{"finding_id":"b:COD-2:0123abcd","at":"2026-11-02T08:00:00Z","note":null}]' ;;
          *) print -r -- '[{"findings":[{"id":"a:COD-1:0123abcd","ticket":"COD-1","kind":"a","key":"k","severity":"note","evidence":[],"fix":"do it"}]}]' ;;
        esac; }`,
        `supabase_insert_checked() { print -r -- "$1|$2" >> "${t('insert')}"; ${
          opts.store === 'fail' ? 'return 1' : 'return 0'
        }; }`,
        `node() { print -r -- "$*" >> "${t('node')}"; ${
          opts.check === 'fail'
            ? 'print -r -- \'{"ok":false,"error":{"message":"failed: action 2 has no ticket"}}\'; return 1'
            : 'print -r -- \'{"ok":true,"result":{"host":"nuc","brief":"b"}}\''
        }; }`,
        // A one-liner in run.sh, so fn() can't cut it out
        'review_line() { print -r -- "$(date +%F) · $*" > "$HOME_DIR/review-line"; }',
        fn('run_outcome'),
        fn('review_run'),
        'review_run'
      ].join('\n');
      const r = spawnSync('zsh', ['-c', script], {
        encoding: 'utf8',
        env: { PATH: process.env['PATH'] ?? '', HOME: home }
      });
      const lines = (name: string) =>
        existsSync(t(name))
          ? readFileSync(t(name), 'utf8').trim().split('\n')
          : [];
      return {
        stderr: r.stderr,
        inserts: lines('insert'),
        records: lines('record'),
        nodes: lines('node'),
        selects: lines('select'),
        notices: lines('notice')
      };
    };
    const file = (name: string) =>
      existsSync(join(home, name))
        ? readFileSync(join(home, name), 'utf8').trim()
        : null;

    it('stores the row when the check passes, and stamps the run', () => {
      const r = review({ files: { 'review-requested': '' } });
      expect(r.inserts).toEqual(['reviews|{"host":"nuc","brief":"b"}']);
      expect(r.nodes).toHaveLength(1);
      expect(r.nodes[0]).toMatch(
        /review-check \S*\/review-in\.json --host nuc --cost 1\.2 --model opus --json$/
      );
      expect(r.records.join('\n')).not.toContain('warn');
      // The session's file was moved into the queue home before it was read
      expect(existsSync(join(home, 'review-out', 'review-out.json'))).toBe(
        false
      );
      expect(file('review-in.json')).toBe('{}');
      expect(file('review-requested')).toBeNull();
      expect(file('review-ran-on')).toBe(day(0));
      expect(file('review-ran-at')).toMatch(/^\d+$/);
      expect(file('review-line')).toMatch(
        / · ran \d\d:\d\d, 4 actions, \$1\.20$/
      );
      expect(file('review-view.json')).toBe('{"tree":[]}');
      expect(r.selects[0]).toMatch(
        /^review_dismissals at=gte\.\d{4}-\d\d-\d\d/
      );
    });

    it('hands over 90 days of dismissals, each with the finding it names', () => {
      const r = review({});
      const since = new Date(Date.now() - 90 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      expect(r.selects[0]).toContain(`at=gte.${since}`);
      expect(r.selects[1]).toMatch(/^reviews at=gte\.[\d-]+&select=findings$/);
      expect(r.selects[1]).toContain(`at=gte.${since}`);
      expect(JSON.parse(file('review-dismissed.json') ?? '')).toEqual([
        {
          finding_id: 'a:COD-1:0123abcd',
          at: '2026-11-01T08:00:00Z',
          note: 'fine',
          ticket: 'COD-1',
          kind: 'a',
          key: 'k',
          fix: 'do it'
        },
        {
          finding_id: 'b:COD-2:0123abcd',
          at: '2026-11-02T08:00:00Z',
          note: null
        }
      ]);
      expect(file('review-dismissals.tmp')).toBeNull();
    });

    it('warns and does not report success when the store fails', () => {
      const r = review({ store: 'fail' });
      expect(r.inserts).toHaveLength(1);
      expect(r.records).toEqual(['warn  review: not stored']);
      expect(file('review-line')).toMatch(/ · failed: not stored$/);
      expect(file('review-line')).not.toContain('actions');
    });

    it('stores nothing and warns when the check fails', () => {
      const r = review({ check: 'fail' });
      expect(r.inserts).toEqual([]);
      expect(r.records).toEqual(['warn  review: action 2 has no ticket']);
      expect(file('review-line')).toMatch(/ · failed: action 2 has no ticket$/);
    });

    it.each(['symlink', 'missing'] as const)(
      'stores nothing and warns when the out file is %s',
      (out) => {
        const r = review({ out });
        expect(r.nodes).toEqual([]);
        expect(r.inserts).toEqual([]);
        expect(r.records).toEqual([
          'warn  review: the out file is not a plain file'
        ]);
        expect(file('review-line')).toMatch(
          / · failed: the out file is not a plain file$/
        );
      }
    );

    it('stores nothing and warns on a failed: verdict', () => {
      const r = review({ result: 'failed: no queue to read' });
      expect(r.inserts).toEqual([]);
      expect(r.nodes).toEqual([]);
      expect(r.records[0]).toMatch(/^warn {2}review: no queue to read/);
    });

    it('stores nothing and warns without a verdict', () => {
      const r = review({ result: 'all done' });
      expect(r.inserts).toEqual([]);
      expect(r.records).toEqual([
        expect.stringMatching(/^warn {2}review: no verdict/)
      ]);
      expect(file('review-line')).toMatch(/ · no verdict$/);
    });

    it('records limited, not a failure, and holds the claude runs', () => {
      const r = review({ limited: true });
      expect(r.records).toHaveLength(1);
      expect(r.records[0]).toMatch(
        /^limited {2}review: Session limit reached · resets 7:10am \(UTC\), log /
      );
      expect(r.records.join('\n')).not.toContain('failed');
      expect(r.notices).toEqual([
        expect.stringMatching(
          /^info\|Agent queue: session limit reached, launches held until \d\d:\d\d UTC$/
        )
      ]);
      expect(r.inserts).toEqual([]);
      expect(r.nodes).toEqual([]);
      const hold = JSON.parse(file('limited-until.json') ?? '') as {
        until: number;
      };
      expect(hold.until).toBeGreaterThan(Date.now() / 1000);
      expect(file('review-line')).toMatch(
        / · session limit, runs after the reset$/
      );
    });

    it('puts the stamps back after a limit, and a desk request with them', () => {
      const asked = review({
        limited: true,
        files: { 'review-requested': '' }
      });
      expect(asked.stderr).toBe('');
      expect(file('review-ran-on')).toBeNull();
      expect(file('review-ran-at')).toBeNull();
      expect(file('review-requested')).toBe('');
    });

    it('leaves no request behind when none was made', () => {
      review({ limited: true });
      expect(file('review-ran-on')).toBeNull();
      expect(file('review-requested')).toBeNull();
    });

    it('tells of a hold once', () => {
      review({ limited: true });
      const again = review({ limited: true });
      // The notices file accumulates: the second run adds none
      expect(again.notices).toHaveLength(1);
    });
  });
});

// In the container every claude run is the session user's, so the memory path is that user's
describe('run.sh MEMORY_DIR', () => {
  requireTools('zsh');

  const block =
    SCRIPT.match(
      /^MEMORY_DIR=.*\n(?:#.*\n)*if \[\[ "\$\{AGENT_QUEUE_HOST:-\}" == container \]\]; then\n[\s\S]*?\nfi\n/m
    )?.[0] ?? '';

  const memoryDir = (env: Record<string, string>) =>
    spawnSync('zsh', ['-c', `${block}\nprint -r -- "$MEMORY_DIR"`], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '', ...env }
    }).stdout.trim();

  it("is the session user's in the container, whatever the setting says", () => {
    expect(block).not.toBe('');
    expect(
      memoryDir({
        AGENT_QUEUE_HOST: 'container',
        AGENT_QUEUE_REPO: '/work/codeware-dev',
        AGENT_QUEUE_MEMORY_DIR: '/elsewhere/memory'
      })
    ).toBe('/home/session/.claude/projects/-work-codeware-dev/memory');
    expect(
      memoryDir({
        AGENT_QUEUE_HOST: 'container',
        AGENT_QUEUE_REPO: '/work/codeware-dev',
        AGENT_QUEUE_SESSION_HOME: '/h/s'
      })
    ).toBe('/h/s/.claude/projects/-work-codeware-dev/memory');
  });

  it('is the setting elsewhere', () => {
    expect(
      memoryDir({ AGENT_QUEUE_REPO: '/r', AGENT_QUEUE_MEMORY_DIR: '/m' })
    ).toBe('/m');
  });
});

// A limit never ran the session, so the claude runs give their stamps back and the idle tick waits
describe('run.sh session limit', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';

  it('removes the suggest and devlog stamp of a limited run', () => {
    expect(fn('suggest_run')).toContain(
      'limited) rm -f "$HOME_DIR/suggest-ran-on"'
    );
    expect(fn('devlog_run')).toContain(
      'rm -f "$HOME_DIR/devlog-ran-on"; devlog_line'
    );
    expect(fn('devlog_run')).toContain('if [[ "$outcome" == limited ]]');
  });

  it('sets the outcome in run_outcome before the cap and failure branches', () => {
    const run = fn('run_outcome');
    expect(run).toContain('outcome=limited');
    expect(run.indexOf('limit_hold "$result"')).toBeLessThan(
      run.indexOf('error_max_budget_usd')
    );
    expect(run.indexOf('outcome=limited')).toBeLessThan(
      run.indexOf('outcome=failed')
    );
  });

  it('starts no claude run on an idle tick while the limit holds', () => {
    const idle = SCRIPT.slice(SCRIPT.indexOf('if [[ -z "$ready" ]]; then'));
    const held = idle.indexOf('if limit_at="$(limit_held)"; then note');
    expect(held).toBeGreaterThan(idle.indexOf('if $check;'));
    expect(held).toBeLessThan(idle.indexOf('review-requested'));
    expect(held).toBeLessThan(idle.indexOf('case "$gate" in'));
  });

  it('holds planning too, after the --check report', () => {
    const at = SCRIPT.indexOf('skip: session limit, planning held until');
    expect(at).toBeGreaterThan(SCRIPT.lastIndexOf('would plan one of'));
    expect(at).toBeLessThan(SCRIPT.indexOf('to_main planning'));
  });

  it('reports the hold on --check, idle or not', () => {
    expect(
      SCRIPT.match(/print -r -- "limit: claude runs held until \$limit_at"/g)
    ).toHaveLength(2);
  });

  it('hands the launch guard the lift time', () => {
    expect(SCRIPT).toContain('limited_until="$(limit_held || true)"');
    expect(SCRIPT).toContain(
      'limitedUntil: (if $limited == "" then null else $limited end)'
    );
  });
});

describe('run.sh platform step', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh');
  const CREDS = {
    FLY_API_TOKEN: 'fly-secret',
    PLATFORM_DATABASE_URL: 'postgres://db-secret',
    PLATFORM_INFISICAL_CLIENT_ID: 'inf-id',
    PLATFORM_INFISICAL_CLIENT_SECRET: 'inf-secret',
    PLATFORM_INFISICAL_PROJECT_ID: 'inf-project',
    PLATFORM_SENTRY_AUTH_TOKEN: 'sentry-secret',
    PLATFORM_SENTRY_ORG: 'sentry-org',
    PLATFORM_UMAMI_URL: 'https://umami.test',
    PLATFORM_UMAMI_API_KEY: 'umami-secret'
  };
  let root: string;
  let bin: string;

  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // A stub node standing in for the cdwr command: it logs its arguments and its environment
  const stubNode = (body: string) => {
    writeFileSync(
      join(bin, 'node'),
      `#!/bin/sh\necho "$@" >> "${root}/node.calls"\nenv > "${root}/node.env"\n${body}\n`
    );
    chmodSync(join(bin, 'node'), 0o755);
  };

  // One tick's record_platform, run with the given environment; the detached part is waited for
  const tick = async (
    env: Record<string, string>,
    wait = true,
    move = false,
    stubs: string[] = []
  ) => {
    const script = [
      `exec 2>>"${root}/err"`,
      'set -euo pipefail',
      `HOME_DIR="${root}"; LOGS="${root}"; REPO="${move ? `${root}/work` : root}"; check=false`,
      `note() { print -r -- "$*" >> "${root}/notes"; }`,
      `record() { print -r -- "$*" >> "${root}/records"; }`,
      `notice() { print -r -- "$*" >> "${root}/notices"; }`,
      'telemetry_on() { return 0; }',
      // plain shell variables, as telemetry_env leaves them after reading the .env file
      'typeset +x AGENT_SUPABASE_URL=https://supabase.test AGENT_SUPABASE_SERVICE_KEY=svc',
      'PLATFORM_VARS=(FLY_API_TOKEN PLATFORM_DATABASE_URL PLATFORM_INFISICAL_CLIENT_ID PLATFORM_INFISICAL_CLIENT_SECRET PLATFORM_INFISICAL_PROJECT_ID PLATFORM_SENTRY_AUTH_TOKEN PLATFORM_SENTRY_ORG PLATFORM_UMAMI_URL PLATFORM_UMAMI_API_KEY)',
      'DESK_VARS=(DESK_FLY_TOKEN DESK_INFISICAL_CLIENT_ID DESK_INFISICAL_CLIENT_SECRET DESK_INFISICAL_PROJECT_ID)',
      fn('unexported_env'),
      'platform_env() { unexported_env $PLATFORM_VARS; }',
      'platform_on() { [[ -n "${PLATFORM_DATABASE_URL:-}" && -n "${FLY_API_TOKEN:-}" ]]; }',
      fn('platform_warn'),
      fn('implement_live'),
      fn('implement_near'),
      fn('run_lock_live'),
      fn('take_run_lock'),
      fn('drop_run_lock'),
      fn('to_main'),
      fn('platform_move'),
      ...stubs,
      fn('record_platform'),
      'platform_env',
      'unexported_env $DESK_VARS',
      move ? 'record_platform move' : 'record_platform',
      // a sibling child process after the step, as a claude launch would be
      `env > "${root}/sibling.env"`
    ].join('\n');
    const res = spawnSync('zsh', ['-c', script], {
      env: { ...process.env, PATH: `${bin}:${process.env['PATH']}`, ...env },
      stdio: 'ignore'
    });
    expect(res.status).toBe(0);
    for (
      let i = 0;
      wait && i < 100 && existsSync(join(root, 'platform.lock'));
      i++
    )
      await sleep(50);
    expect(read('err')).toBe('');
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'platform-'));
    bin = join(root, 'bin');
    mkdirSync(bin);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('runs every tick, after the move to main and before the check-in', () => {
    expect(fn('record_platform')).toContain('record_platform()');
    const at = SCRIPT.indexOf('\nrecord_platform\n');
    const lock = SCRIPT.indexOf(
      'take_run_lock $$',
      SCRIPT.indexOf('\npaused=false\n')
    );
    const toMain = SCRIPT.indexOf('to_main platform\n', lock);
    expect(lock).toBeGreaterThan(-1);
    expect(at).toBeGreaterThan(SCRIPT.indexOf('\npaused=false\n'));
    expect(at).toBeGreaterThan(lock);
    expect(at).toBeGreaterThan(toMain);
    expect(at).toBeLessThan(SCRIPT.indexOf('\nCHECKIN_ID=""'));
    // inside the unpaused block: the implementing session is checked and origin fetched first
    const live = SCRIPT.indexOf('implement_near', lock);
    const fetch = SCRIPT.indexOf('fetch -q origin', lock);
    expect(live).toBeGreaterThan(lock);
    expect(fetch).toBeGreaterThan(live);
    expect(toMain).toBeGreaterThan(fetch);
    // and the platform step moves too, in its own block
    const step = SCRIPT.indexOf('if $platform; then\n');
    expect(SCRIPT.slice(step, SCRIPT.indexOf('\nfi\n', step))).toContain(
      'record_platform move'
    );
  });

  it('runs alone with --platform: no desk commands, pause or queue lock', () => {
    expect(SCRIPT).toContain(
      'platform=false; [[ "${1:-}" == "--platform" ]] && platform=true'
    );
    expect(SCRIPT).toContain('\n$platform || apply_commands\n');
    const block =
      'if $platform; then\n  platform_due && record_platform move\n  motion_watch\n  exit 0\nfi\n';
    const at = SCRIPT.indexOf(block);
    expect(at).toBeGreaterThan(SCRIPT.indexOf('\nrecord_platform() {\n'));
    expect(at).toBeLessThan(SCRIPT.indexOf('\npaused=false\n'));
    // platform_move's own mkdir sits above; the tick's queue lock comes after the block
    expect(at).toBeLessThan(
      SCRIPT.indexOf('take_run_lock $$', SCRIPT.indexOf('\npaused=false\n'))
    );
    expect(at).toBeLessThan(SCRIPT.indexOf("trap 'st=$?; on_exit"));
  });

  it('is due unless a collection started under 5 minutes ago', () => {
    const due = (stamp?: string) => {
      if (stamp !== undefined)
        writeFileSync(join(root, 'platform-ran-at'), stamp);
      return spawnSync(
        'zsh',
        [
          '-c',
          [`HOME_DIR="${root}"`, fn('platform_due'), 'platform_due'].join('\n')
        ],
        { encoding: 'utf8' }
      ).status;
    };
    const ago = (s: number) => `${Math.floor(Date.now() / 1000) - s}\n`;
    expect(due()).toBe(0);
    expect(due(ago(60))).not.toBe(0);
    expect(due(ago(240))).not.toBe(0);
    expect(due(ago(400))).toBe(0);
    expect(due('garbage\n')).toBe(0);
  });

  it('stamps the start of each collection', async () => {
    stubNode('exit 0');
    const before = Math.floor(Date.now() / 1000);
    await tick(CREDS);
    const stamp = Number(read('platform-ran-at'));
    expect(stamp).toBeGreaterThanOrEqual(before);
    expect(stamp).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
  });

  it('leaves the stamp alone when another collection holds the lock', async () => {
    stubNode('exit 0');
    mkdirSync(join(root, 'platform.lock'));
    await tick(CREDS, false);
    expect(read('platform-ran-at')).toBe('');
  });

  it('runs the command while the queue is paused', async () => {
    stubNode('exit 0');
    writeFileSync(join(root, 'paused'), '');
    await tick(CREDS);
    expect(read('node.calls')).toBe(
      'tools/cdwr/bin/cdwr.mjs agent platform-record --yes --json\n'
    );
    expect(read('records')).toBe('');
  });

  describe('with the move to main', () => {
    const git = (cwd: string, ...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
        { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      ).trim();
    const work = () => join(root, 'work');
    const originHead = () => git(join(root, 'origin'), 'rev-parse', 'HEAD');

    // A checkout one commit behind origin/main, fetched; node records what it sees when it runs
    const setup = (lockChanged = false) => {
      const origin = join(root, 'origin');
      mkdirSync(origin);
      git(origin, 'init', '-q', '-b', 'main');
      writeFileSync(join(origin, 'pnpm-lock.yaml'), 'a\n');
      git(origin, 'add', 'pnpm-lock.yaml');
      git(origin, 'commit', '-q', '-m', 'one');
      git(root, 'clone', '-q', origin, work());
      if (lockChanged) writeFileSync(join(origin, 'pnpm-lock.yaml'), 'b\n');
      git(origin, 'commit', '-q', '--allow-empty', '-am', 'two');
      // where to_main writes its marker
      mkdirSync(join(work(), 'node_modules'));
      writeFileSync(join(bin, 'pnpm'), '#!/bin/sh\nexit 0\n');
      chmodSync(join(bin, 'pnpm'), 0o755);
      stubNode(
        `git -C "${work()}" rev-parse HEAD > "${root}/node.head"\n` +
          `if [ -d "${root}/lock" ]; then echo held; else echo free; fi > "${root}/node.lock"`
      );
    };
    const collected = () => read('node.calls') !== '';

    it('moves the checkout before the command, without the queue lock held then or after', async () => {
      setup();
      const before = git(work(), 'rev-parse', 'HEAD');
      expect(before).not.toBe(originHead());
      await tick(CREDS, true, true);
      expect(read('node.head').trim()).toBe(originHead());
      expect(read('node.lock').trim()).toBe('free');
      expect(existsSync(join(root, 'lock'))).toBe(false);
      expect(read('node.calls')).toBe(
        'tools/cdwr/bin/cdwr.mjs agent platform-record --yes --json\n'
      );
    });

    it('leaves the checkout alone without move', async () => {
      setup();
      const before = git(work(), 'rev-parse', 'HEAD');
      await tick(CREDS);
      expect(collected()).toBe(true);
      expect(git(work(), 'rev-parse', 'HEAD')).toBe(before);
    });

    it('skips the move while a run holds the queue lock, and leaves the lock', async () => {
      setup();
      const before = git(work(), 'rev-parse', 'HEAD');
      mkdirSync(join(root, 'lock'));
      await tick(CREDS, true, true);
      expect(collected()).toBe(true);
      expect(read('node.head').trim()).toBe(before);
      expect(read('notes')).toContain('a run holds the lock');
      expect(existsSync(join(root, 'lock'))).toBe(true);
    });

    it('skips the move while an implementing session runs', async () => {
      setup();
      const before = git(work(), 'rev-parse', 'HEAD');
      mkdirSync(join(root, 'implement.lock'));
      writeFileSync(join(root, 'implement.lock', 'pid'), `${process.pid}\n`);
      await tick(CREDS, true, true);
      expect(collected()).toBe(true);
      expect(read('node.head').trim()).toBe(before);
      expect(read('notes')).toContain('an implementing session runs');
      expect(existsSync(join(root, 'lock'))).toBe(false);
    });

    it('skips the move after a launch that holds no implement.lock yet', async () => {
      setup();
      const before = git(work(), 'rev-parse', 'HEAD');
      writeFileSync(join(root, 'launch.json'), '{}\n');
      await tick(CREDS, true, true);
      expect(collected()).toBe(true);
      expect(read('node.head').trim()).toBe(before);
      expect(read('notes')).toContain('an implementing session runs');
    });

    it('moves once a launch is a minute old', async () => {
      setup();
      writeFileSync(join(root, 'launch.json'), '{}\n');
      const old = new Date(Date.now() - 2 * 60 * 1000);
      utimesSync(join(root, 'launch.json'), old, old);
      await tick(CREDS, true, true);
      expect(read('node.head').trim()).toBe(originHead());
    });

    it('keeps platform.lock fresh while it moves, and stops after', () => {
      const move = fn('platform_move');
      const beat = move.indexOf('touch "$HOME_DIR/platform.lock"');
      expect(beat).toBeGreaterThan(move.indexOf('take_run_lock'));
      expect(move.indexOf('for i in {1..30}; do sleep 60;')).toBeGreaterThan(
        -1
      );
      // the trap stops it on a signal, and the move stops it before the lock goes
      expect(move).toContain("trap 'kill $beat 2>/dev/null; drop_run_lock");
      const stop = move.lastIndexOf('kill $beat 2>/dev/null\n');
      expect(stop).toBeGreaterThan(move.indexOf('to_main platform quiet'));
      expect(stop).toBeLessThan(move.lastIndexOf('drop_run_lock'));
    });

    it('checks for an implementing session under the queue lock', () => {
      const move = fn('platform_move');
      expect(move.indexOf('implement_near')).toBeGreaterThan(
        move.indexOf('take_run_lock')
      );
    });

    it('notes a dirty worktree, records nothing and still collects', async () => {
      setup(true);
      const before = git(work(), 'rev-parse', 'HEAD');
      writeFileSync(join(work(), 'pnpm-lock.yaml'), 'dirty\n');
      await tick(CREDS, true, true);
      expect(collected()).toBe(true);
      expect(read('node.head').trim()).toBe(before);
      expect(read('notes')).toContain('worktree not clean');
      expect(read('records')).toBe('');
      expect(existsSync(join(root, 'lock'))).toBe(false);
    });

    it('notes a failed fetch and still collects', async () => {
      setup();
      const before = git(work(), 'rev-parse', 'HEAD');
      git(work(), 'remote', 'set-url', 'origin', join(root, 'missing'));
      await tick(CREDS, true, true);
      expect(collected()).toBe(true);
      expect(read('node.head').trim()).toBe(before);
      expect(read('notes')).toContain('warn: fetch failed');
      expect(read('records')).toBe('');
      expect(existsSync(join(root, 'lock'))).toBe(false);
    });
  });

  it('skips silently without the credentials', async () => {
    stubNode('exit 0');
    const { FLY_API_TOKEN: _fly, ...noFly } = CREDS;
    const { PLATFORM_DATABASE_URL: _db, ...noDb } = CREDS;
    await tick(noFly);
    await tick(noDb);
    await tick({});
    await sleep(200);
    expect(read('node.calls')).toBe('');
    expect(read('notes')).toBe('');
    expect(existsSync(join(root, 'platform.lock'))).toBe(false);
  });

  it('passes the credentials to the command alone, never to other children', async () => {
    stubNode('exit 0');
    writeFileSync(
      join(root, 'env-file'),
      'PLATFORM_INFISICAL_PROJECT_ID="from-file"\n'
    );
    const { PLATFORM_INFISICAL_PROJECT_ID: _p, ...exported } = CREDS;
    await tick({
      ...exported,
      DESK_FLY_TOKEN: 'desk-secret',
      AGENT_QUEUE_ENV_FILE: join(root, 'env-file')
    });
    const node = read('node.env');
    // the desk's write credentials stay out of the platform read
    expect(node).not.toMatch(/DESK_|desk-secret/);
    for (const [key, value] of Object.entries(exported))
      expect(node).toContain(`${key}=${value}`);
    expect(node).toContain('PLATFORM_INFISICAL_PROJECT_ID=from-file');
    expect(node).toContain('AGENT_SUPABASE_URL=https://supabase.test');
    expect(node).toContain('AGENT_SUPABASE_SERVICE_KEY=svc');
    expect(node).toContain(`AGENT_QUEUE_HOME=${root}`);
    const sibling = read('sibling.env');
    expect(sibling).not.toMatch(
      /FLY_API_TOKEN|PLATFORM_|DESK_|fly-secret|db-secret|sentry-secret|umami-secret|desk-secret/
    );
  });

  describe('the deploy read token', () => {
    // github-app.sh stand-ins: app_token logs what it was asked for and exports the token
    const app = (minted: boolean) => [
      `app_env() { print -r -- "env $1" >> "${root}/app.calls"; ${minted ? 'return 0' : 'return 1'}; }`,
      `app_token() { print -r -- "token $1" >> "${root}/app.calls"; export GH_TOKEN=ghs_read GITHUB_TOKEN=ghs_read; }`
    ];

    it('mints a read-only token and gives it to the command alone', async () => {
      stubNode('exit 0');
      await tick(CREDS, true, false, app(true));
      expect(read('app.calls')).toBe(
        `env ${root}/tools/cdwr/.env\ntoken {"actions":"read","metadata":"read"}\n`
      );
      expect(read('node.env')).toContain('PLATFORM_GITHUB_TOKEN=ghs_read');
      // CI may set its own GITHUB_TOKEN; only the minted one must stay in the mint's subshell
      expect(read('node.env')).not.toMatch(
        /^(GH_TOKEN|GITHUB_TOKEN)=ghs_read$/m
      );
      expect(read('sibling.env')).not.toContain('ghs_read');
    });

    it('runs the command anonymously when the app is not there', async () => {
      stubNode('exit 0');
      await tick(CREDS, true, false, app(false));
      expect(read('app.calls')).toBe(`env ${root}/tools/cdwr/.env\n`);
      expect(read('notes')).toContain(
        'warn: platform: the deploy read goes anonymous'
      );
      expect(read('node.env')).toMatch(/^PLATFORM_GITHUB_TOKEN=$/m);
      expect(read('node.calls')).toBe(
        'tools/cdwr/bin/cdwr.mjs agent platform-record --yes --json\n'
      );
    });
  });

  it('reads the desk write credentials from the env file and leaves them unexported', () => {
    writeFileSync(
      join(root, 'env-file'),
      [
        'DESK_FLY_TOKEN="from-file"',
        'DESK_INFISICAL_CLIENT_ID=file-id',
        'DESK_INFISICAL_CLIENT_SECRET=file-secret',
        'OTHER_VAR=ignored'
      ].join('\n') + '\n'
    );
    const script = [
      `REPO="${root}"`,
      'DESK_VARS=(DESK_FLY_TOKEN DESK_INFISICAL_CLIENT_ID DESK_INFISICAL_CLIENT_SECRET DESK_INFISICAL_PROJECT_ID)',
      fn('unexported_env'),
      'unexported_env $DESK_VARS',
      'print -r -- "$DESK_FLY_TOKEN|$DESK_INFISICAL_CLIENT_ID|$DESK_INFISICAL_CLIENT_SECRET|${OTHER_VAR:-unset}|${DESK_INFISICAL_PROJECT_ID:-unset}" > "$ROOT/vars"',
      'env > "$ROOT/sibling.env"'
    ].join('\n');
    const res = spawnSync('zsh', ['-c', script], {
      env: {
        ...process.env,
        ROOT: root,
        AGENT_QUEUE_ENV_FILE: join(root, 'env-file'),
        // already exported: it wins over the file, and is unexported
        DESK_INFISICAL_CLIENT_ID: 'from-env'
      },
      stdio: 'ignore'
    });
    expect(res.status).toBe(0);
    expect(read('vars')).toBe('from-file|from-env|file-secret|unset|unset\n');
    expect(read('sibling.env')).not.toMatch(
      /DESK_|from-file|from-env|file-secret/
    );
  });

  it('reads the platform and desk credentials from the vault file, unexported', () => {
    writeFileSync(
      join(root, 'vault.env'),
      [
        'FLY_API_TOKEN=vault-fly',
        'PLATFORM_DATABASE_URL=postgres://vault-db',
        'DESK_FLY_TOKEN=vault-desk',
        'AGENT_COPILOT_TOKEN=vault-copilot'
      ].join('\n') + '\n'
    );
    const script = [
      `REPO="${root}"`,
      fn('unexported_env'),
      'unexported_env FLY_API_TOKEN PLATFORM_DATABASE_URL DESK_FLY_TOKEN AGENT_COPILOT_TOKEN',
      'print -r -- "$FLY_API_TOKEN|$PLATFORM_DATABASE_URL|$DESK_FLY_TOKEN|$AGENT_COPILOT_TOKEN" > "$ROOT/vars"',
      'env > "$ROOT/sibling.env"'
    ].join('\n');
    const res = spawnSync('zsh', ['-c', script], {
      env: {
        PATH: process.env['PATH'] ?? '',
        HOME: root,
        ROOT: root,
        AGENT_QUEUE_VAULT_FILE: join(root, 'vault.env')
      },
      stdio: 'ignore'
    });
    expect(res.status).toBe(0);
    expect(read('vars')).toBe(
      'vault-fly|postgres://vault-db|vault-desk|vault-copilot\n'
    );
    expect(read('sibling.env')).not.toMatch(/vault-/);
  });

  it('keeps the Sentry and Umami reads optional', () => {
    expect(SCRIPT).toContain(
      'platform_on() { [[ -n "${PLATFORM_DATABASE_URL:-}" && -n "${FLY_API_TOKEN:-}" ]]; }'
    );
  });

  it('never exports them in the script', () => {
    expect(SCRIPT).not.toMatch(/export [^\n]*(FLY_API_TOKEN|PLATFORM_)/);
    expect(SCRIPT).toContain('typeset -g +x "$v"');
  });

  it('warns about a failed run on the next tick, once an hour', async () => {
    stubNode('exit 3');
    await tick(CREDS);
    // The failure is only known to the next tick
    expect(read('records')).toBe('');
    await tick(CREDS);
    expect(read('records')).toBe(
      'warn  platform: cdwr agent platform-record failed (3)\n'
    );
    await tick(CREDS);
    await tick(CREDS);
    // Noted each time, a row for the first only
    expect(read('notes').match(/warn: platform rows:/g)).toHaveLength(3);
    expect(read('records').match(/platform:/g)).toHaveLength(1);
    // An urgent notice inside the same throttle
    expect(read('notices')).toBe(
      'urgent platform Platform: cdwr agent platform-record failed (3)\n'
    );
    // The queue is never stopped: the stub ran every tick
    expect(read('node.calls').split('\n').filter(Boolean)).toHaveLength(4);
  });

  it('stops a run at its deadline and warns', async () => {
    stubNode('exec sleep 30');
    await tick({ ...CREDS, AGENT_QUEUE_PLATFORM_DEADLINE: '1' });
    expect(read('platform-status')).toBe(
      'cdwr agent platform-record timed out after 1s\n'
    );
    await tick({ ...CREDS, AGENT_QUEUE_PLATFORM_DEADLINE: '1' });
    expect(read('records')).toContain(
      'platform: cdwr agent platform-record timed out'
    );
  });

  it('lets only one collect at a time, and clears a stale lock', async () => {
    stubNode('exit 0');
    mkdirSync(join(root, 'platform.lock'));
    await tick(CREDS, false);
    await sleep(200);
    expect(read('node.calls')).toBe('');
    const old = new Date(Date.now() - 10 * 60 * 1000);
    utimesSync(join(root, 'platform.lock'), old, old);
    await tick(CREDS);
    expect(read('node.calls')).not.toBe('');
  });
});

describe('run.sh motion watch', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  const CREDS = { FLY_API_TOKEN: 'fly-secret', PLATFORM_DATABASE_URL: 'db' };
  const OPEN = '[{"run_id":1}]';
  const READ = 'tools/cdwr/bin/cdwr.mjs agent platform-machines --yes --json\n';
  let root: string;
  let bin: string;

  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  // The Nth read of a table gets the Nth line of its answer file, the last line after that
  const answer = (table: string, ...lines: string[]) =>
    writeFileSync(join(root, `answer.${table}`), lines.join('\n') + '\n');
  const calls = () => read('node.calls').split('\n').filter(Boolean);

  // One tick's motion_watch; the detached loop is waited for through motion.lock
  const tick = async (
    env: Record<string, string> = {},
    { check = false, wait = true } = {}
  ) => {
    const script = [
      `exec 2>>"${root}/err"`,
      'set -euo pipefail',
      `HOME_DIR="${root}"; LOGS="${root}"; REPO="${root}"; ROOT="${root}"; check=${check}`,
      `note() { print -r -- "$*" >> "${root}/notes"; }`,
      `record() { print -r -- "$*" >> "${root}/records"; }`,
      'telemetry_on() { return 0; }',
      'telemetry_host() { print -r -- testhost; }',
      'typeset +x AGENT_SUPABASE_URL=https://supabase.test AGENT_SUPABASE_SERVICE_KEY=svc',
      'platform_on() { [[ -n "${PLATFORM_DATABASE_URL:-}" && -n "${FLY_API_TOKEN:-}" ]]; }',
      // FAIL as an answer line is a read that failed
      'supabase_select_checked() {',
      '  local n out',
      '  print -r -- "$1 $2" >> "$ROOT/selects"',
      '  n=$(grep -c "^$1 " "$ROOT/selects")',
      '  [[ -r "$ROOT/answer.$1" ]] || { print -r -- "[]"; return 0; }',
      `  out="$(awk -v n=$n 'NR==n{print;f=1} {l=$0} END{if(!f)print l}' "$ROOT/answer.$1")"`,
      '  [[ "$out" == FAIL ]] && return 1',
      '  print -r -- "$out"',
      '}',
      fn('motion_now'),
      fn('motion_read'),
      fn('motion_watch'),
      'motion_watch'
    ].join('\n');
    const res = spawnSync('zsh', ['-c', script], {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env['PATH']}`,
        AGENT_QUEUE_MOTION_INTERVAL: '0',
        ...CREDS,
        ...env
      },
      stdio: 'ignore'
    });
    expect(res.status).toBe(0);
    for (
      let i = 0;
      wait && i < 300 && existsSync(join(root, 'motion.lock'));
      i++
    )
      await sleep(50);
    expect(read('err')).toBe('');
  };
  const selects = (table: string) =>
    read('selects')
      .split('\n')
      .filter((l) => l.startsWith(`${table} `)).length;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'motion-'));
    bin = join(root, 'bin');
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'node'),
      `#!/bin/sh\necho "$@" >> "${root}/node.calls"\nenv > "${root}/node.env"\n`
    );
    chmodSync(join(bin, 'node'), 0o755);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('reads every app while a deploy is open, then once more', async () => {
    answer('deploy_runs', OPEN, '[]');
    await tick();
    expect(calls()).toEqual([READ.trim(), READ.trim()]);
    // the tick's read is the loop's first
    expect(selects('deploy_runs')).toBe(2);
    // the platform's Fly token, named on its own, as FLY_ACCESS_TOKEN too
    expect(read('node.env')).toContain('FLY_API_TOKEN=fly-secret');
    expect(read('node.env')).toContain('FLY_ACCESS_TOKEN=fly-secret');
    expect(read('notes')).toContain('motion: started');
    expect(read('notes')).toContain('motion: ended');
    expect(existsSync(join(root, 'motion.lock'))).toBe(false);
  });

  it('reads the app of a pending restart', async () => {
    answer('desk_commands', '[{"args":{"app":"cdwr-cms-acme"}}]', '[]');
    await tick();
    expect(calls()).toEqual([
      'tools/cdwr/bin/cdwr.mjs agent platform-machines --app cdwr-cms-acme --yes --json',
      'tools/cdwr/bin/cdwr.mjs agent platform-machines --app cdwr-cms-acme --yes --json'
    ]);
  });

  it('ignores an app name that is not a cdwr app', async () => {
    answer('desk_commands', '[{"args":{"app":"x; rm"}}]');
    await tick();
    expect(calls()).toEqual([]);
    expect(read('notes')).not.toContain('motion: started');
    expect(existsSync(join(root, 'motion.lock'))).toBe(false);
  });

  it('waits after a recent merge without a read, and ends once it is old', async () => {
    answer('github_events', '[{"subject":"x"}]', '[]');
    await tick();
    expect(read('notes')).toContain('motion: started');
    expect(selects('github_events')).toBe(2);
    expect(calls()).toEqual([]);
    expect(existsSync(join(root, 'motion.lock'))).toBe(false);
  });

  it('skips the read while platform.lock is held', async () => {
    mkdirSync(join(root, 'platform.lock'));
    answer('deploy_runs', OPEN, '[]');
    await tick();
    expect(selects('deploy_runs')).toBe(2);
    expect(calls()).toEqual([]);
    expect(existsSync(join(root, 'motion.lock'))).toBe(false);
  });

  it('keeps reading through a failed read, and starts nothing on one', async () => {
    answer('deploy_runs', OPEN, 'FAIL', '[]');
    await tick();
    expect(calls()).toEqual([READ.trim(), READ.trim(), READ.trim()]);
    rmSync(join(root, 'node.calls'));
    rmSync(join(root, 'selects'));
    answer('deploy_runs', 'FAIL');
    await tick();
    expect(calls()).toEqual([]);
    expect(selects('desk_commands')).toBe(0);
  });

  it('starts a restart read after the ceiling, but no deploy read', async () => {
    writeFileSync(
      join(root, 'motion-ceiling-at'),
      `${Math.floor(Date.now() / 1000)}\n`
    );
    answer('deploy_runs', OPEN);
    await tick({}, { wait: false });
    expect(existsSync(join(root, 'motion.lock'))).toBe(false);
    answer('deploy_runs', '[]');
    answer('desk_commands', '[{"args":{"app":"cdwr-cms-acme"}}]', '[]');
    await tick();
    expect(calls()).toHaveLength(2);
  });

  it('starts nothing when nothing is in motion', async () => {
    await tick();
    expect(selects('deploy_runs')).toBe(1);
    expect(calls()).toEqual([]);
    expect(read('notes')).toBe('');
    expect(existsSync(join(root, 'motion.lock'))).toBe(false);
  });

  it('stops at the ceiling, warns on the next tick and stays stopped', async () => {
    answer('deploy_runs', OPEN);
    await tick({
      AGENT_QUEUE_MOTION_CEILING: '2',
      AGENT_QUEUE_MOTION_INTERVAL: '1'
    });
    expect(calls().length).toBeGreaterThanOrEqual(2);
    expect(read('motion-status')).toContain('still in motion after 0 minutes');
    expect(read('notes')).toContain('warn: motion: still in motion');
    expect(existsSync(join(root, 'motion-ceiling-at'))).toBe(true);
    const before = calls().length;
    await tick({ AGENT_QUEUE_MOTION_CEILING: '60' }, { wait: false });
    expect(read('records')).toMatch(/^warn {2}motion: still in motion/);
    expect(existsSync(join(root, 'motion-status'))).toBe(false);
    expect(existsSync(join(root, 'motion.lock'))).toBe(false);
    await sleep(200);
    expect(calls()).toHaveLength(before);
  }, 20000);

  it('runs every tick before the queue lock, and in the --platform step', () => {
    const at = SCRIPT.indexOf('\nmotion_watch\n\n# A pause is deliberate');
    expect(at).toBeGreaterThan(SCRIPT.indexOf('\nmotion_watch() {\n'));
    expect(at).toBeLessThan(SCRIPT.indexOf('\npaused=false\n'));
    expect(SCRIPT).toContain('record_platform move\n  motion_watch\n  exit 0');
  });

  it('never starts under --check', async () => {
    answer('deploy_runs', OPEN);
    await tick({}, { check: true, wait: false });
    await sleep(200);
    expect(read('selects')).toBe('');
    expect(calls()).toEqual([]);
    expect(existsSync(join(root, 'motion.lock'))).toBe(false);
  });
});

describe('run.sh backup step', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh');
  const URL = 'postgres://backup-secret';
  const today = () => new Date().toLocaleDateString('sv');
  let root: string;
  let bin: string;

  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const calls = () => read('node.calls').split('\n').filter(Boolean).length;

  // A stub node standing in for the cdwr command
  const stubNode = (body: string) => {
    writeFileSync(
      join(bin, 'node'),
      `#!/bin/sh\necho "$@" >> "${root}/node.calls"\nenv > "${root}/node.env"\n${body}\n`
    );
    chmodSync(join(bin, 'node'), 0o755);
  };

  // One tick's record_backup, run with the given environment; the detached part is waited for
  const tick = async (env: Record<string, string>) => {
    const script = [
      `exec 2>>"${root}/err"`,
      'set -euo pipefail',
      `HOME_DIR="${root}"; REPO="${root}"; check=false`,
      `note() { print -r -- "$*" >> "${root}/notes"; }`,
      `record() { print -r -- "$*" >> "${root}/records"; }`,
      `notice() { print -r -- "$*" >> "${root}/notices"; }`,
      // The script's own list, so a name missing from it shows here
      SCRIPT.match(/^PLATFORM_VARS=\(.*\)$/m)?.[0] ?? '',
      fn('unexported_env'),
      'platform_env() { unexported_env $PLATFORM_VARS; }',
      fn('backup_warn'),
      fn('record_backup'),
      'platform_env',
      'record_backup',
      `env > "${root}/sibling.env"`
    ].join('\n');
    const res = spawnSync('zsh', ['-c', script], {
      env: { ...process.env, PATH: `${bin}:${process.env['PATH']}`, ...env },
      stdio: 'ignore'
    });
    expect(res.status).toBe(0);
    for (let i = 0; i < 100 && existsSync(join(root, 'backup.lock')); i++)
      await sleep(50);
    expect(read('err')).toBe('');
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'backup-'));
    bin = join(root, 'bin');
    mkdirSync(bin);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('runs every tick, right after the platform step', () => {
    const at = SCRIPT.indexOf('\nrecord_backup\n');
    expect(at).toBeGreaterThan(SCRIPT.indexOf('\nrecord_platform\n'));
    expect(at).toBeLessThan(SCRIPT.indexOf('\nCHECKIN_ID=""\n'));
    expect(SCRIPT).toContain(
      'PLATFORM_DATABASE_URL PLATFORM_BACKUP_DATABASE_URL PLATFORM_INFISICAL_CLIENT_ID'
    );
    expect(SCRIPT).not.toMatch(/export [^\n]*PLATFORM_BACKUP/);
  });

  it('runs once a night, from 02:00', async () => {
    stubNode('exit 0');
    const env = { PLATFORM_BACKUP_DATABASE_URL: URL };
    await tick({ ...env, AGENT_QUEUE_BACKUP_HOUR: '01' });
    expect(calls()).toBe(0);
    expect(read('backup-ran-on')).toBe('');
    // a leading zero is not octal
    await tick({ ...env, AGENT_QUEUE_BACKUP_HOUR: '08' });
    expect(read('node.calls')).toBe(
      'tools/cdwr/bin/cdwr.mjs agent backup --yes --json\n'
    );
    expect(read('backup-ran-on')).toBe(`${today()}\n`);
    expect(read('notes')).toContain('backup: started');
    await tick({ ...env, AGENT_QUEUE_BACKUP_HOUR: '09' });
    expect(calls()).toBe(1);
    // another day
    writeFileSync(join(root, 'backup-ran-on'), '2000-01-01\n');
    await tick({ ...env, AGENT_QUEUE_BACKUP_HOUR: '23' });
    expect(calls()).toBe(2);
  });

  it('does nothing without the url', async () => {
    stubNode('exit 0');
    await tick({ AGENT_QUEUE_BACKUP_HOUR: '05' });
    await sleep(200);
    expect(calls()).toBe(0);
    expect(read('notes')).toBe('');
    expect(read('backup-ran-on')).toBe('');
  });

  it('passes the url to the command alone, never to other children', async () => {
    stubNode('exit 0');
    writeFileSync(
      join(root, 'env-file'),
      `PLATFORM_BACKUP_DATABASE_URL="${URL}"\n`
    );
    await tick({
      AGENT_QUEUE_ENV_FILE: join(root, 'env-file'),
      AGENT_QUEUE_BACKUP_HOUR: '05'
    });
    expect(read('node.env')).toContain(`PLATFORM_BACKUP_DATABASE_URL=${URL}`);
    expect(read('node.env')).toContain(`AGENT_QUEUE_HOME=${root}`);
    expect(read('sibling.env')).not.toMatch(
      /PLATFORM_BACKUP_DATABASE_URL|backup-secret/
    );
  });

  it('unexports an inherited url, so only the command gets it', async () => {
    stubNode('exit 0');
    await tick({
      PLATFORM_BACKUP_DATABASE_URL: URL,
      AGENT_QUEUE_BACKUP_HOUR: '05'
    });
    expect(read('node.env')).toContain(`PLATFORM_BACKUP_DATABASE_URL=${URL}`);
    expect(read('sibling.env')).not.toMatch(
      /PLATFORM_BACKUP_DATABASE_URL|backup-secret/
    );
  });

  it('warns about a failed run once, and clears it', async () => {
    stubNode('exit 3');
    const env = {
      PLATFORM_BACKUP_DATABASE_URL: URL,
      AGENT_QUEUE_BACKUP_HOUR: '05'
    };
    await tick(env);
    expect(read('backup-failed')).toBe('cdwr agent backup failed (3)\n');
    expect(read('records')).toBe('');
    // the same day: no new run, the failure is warned and removed
    await tick(env);
    expect(read('records')).toBe(
      'warn  backup: cdwr agent backup failed (3)\n'
    );
    expect(read('notes')).toContain(
      'warn: backup: cdwr agent backup failed (3)'
    );
    expect(existsSync(join(root, 'backup-failed'))).toBe(false);
    expect(calls()).toBe(1);
  });

  it('sends one urgent notice per hour of throttle', async () => {
    stubNode('exit 3');
    const env = {
      PLATFORM_BACKUP_DATABASE_URL: URL,
      AGENT_QUEUE_BACKUP_HOUR: '05'
    };
    await tick(env);
    expect(read('notices')).toBe('');
    await tick(env);
    expect(read('notices')).toBe(
      'urgent backup Backup: cdwr agent backup failed (3)\n'
    );
    // a second failure inside the hour is noted, not sent again
    writeFileSync(
      join(root, 'backup-failed'),
      'cdwr agent backup failed (4)\n'
    );
    await tick(env);
    expect(read('notices')).toBe(
      'urgent backup Backup: cdwr agent backup failed (3)\n'
    );
    expect(read('notes')).toContain(
      'warn: backup: cdwr agent backup failed (4)'
    );
  });
});

describe('run.sh sweep step', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  const TOKEN = 'fly-secret-token';
  const today = () => new Date().toLocaleDateString('sv');
  let root: string;
  let bin: string;

  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const calls = () => read('node.calls').split('\n').filter(Boolean).length;

  // A stub node standing in for the cdwr command
  const stubNode = (body: string) => {
    writeFileSync(
      join(bin, 'node'),
      `#!/bin/sh\necho "$@" >> "${root}/node.calls"\nenv > "${root}/node.env"\n${body}\n`
    );
    chmodSync(join(bin, 'node'), 0o755);
  };
  // A stub node that writes the sweep's result file
  const stubSweep = (json: string) =>
    stubNode(`printf '%s' '${json}' > "${root}/sweep.json"`);

  const TOKENLESS = 'app_env() { return 1; }; app_token() { return 1; }';
  const MINTED =
    'app_env() { return 0; }; app_token() { GH_TOKEN=gh-read-token; }';

  // One tick's record_sweep, run with the given environment; the detached part is waited for
  const tick = async (env: Record<string, string>, app = TOKENLESS) => {
    const script = [
      `exec 2>>"${root}/err"`,
      'set -euo pipefail',
      `HOME_DIR="${root}"; REPO="${root}"; LOGS="${root}"; check=false`,
      `note() { print -r -- "$*" >> "${root}/notes"; }`,
      `record() { print -r -- "$*" >> "${root}/records"; }`,
      `notice() { print -r -- "$*" >> "${root}/notices"; }`,
      app,
      // The script's own list, so a name missing from it shows here
      SCRIPT.match(/^PLATFORM_VARS=\(.*\)$/m)?.[0] ?? '',
      fn('unexported_env'),
      'platform_env() { unexported_env $PLATFORM_VARS; }',
      fn('sweep_warn'),
      fn('record_sweep'),
      'platform_env',
      'record_sweep',
      `env > "${root}/sibling.env"`
    ].join('\n');
    const res = spawnSync('zsh', ['-c', script], {
      env: { ...process.env, PATH: `${bin}:${process.env['PATH']}`, ...env },
      stdio: 'ignore'
    });
    expect(res.status).toBe(0);
    for (let i = 0; i < 100 && existsSync(join(root, 'sweep.lock')); i++)
      await sleep(50);
    expect(read('err')).toBe('');
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sweep-'));
    bin = join(root, 'bin');
    mkdirSync(bin);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('runs every tick, right after the backup step', () => {
    const at = SCRIPT.indexOf('\nrecord_sweep\n');
    expect(at).toBeGreaterThan(SCRIPT.indexOf('\nrecord_backup\n'));
    expect(at).toBeLessThan(SCRIPT.indexOf('\nCHECKIN_ID=""\n'));
    expect(SCRIPT).not.toMatch(/export [^\n]*PLATFORM_GITHUB_TOKEN/);
  });

  it('runs once a day, from 03:00', async () => {
    stubNode('exit 0');
    const env = { FLY_API_TOKEN: TOKEN };
    await tick({ ...env, AGENT_QUEUE_SWEEP_HOUR: '02' });
    expect(calls()).toBe(0);
    expect(read('sweep-ran-on')).toBe('');
    // a leading zero is not octal
    await tick({ ...env, AGENT_QUEUE_SWEEP_HOUR: '08' });
    expect(read('node.calls')).toBe(
      'tools/cdwr/bin/cdwr.mjs agent sweep --yes --json\n'
    );
    expect(read('sweep-ran-on')).toBe(`${today()}\n`);
    expect(read('notes')).toContain('sweep: started');
    await tick({ ...env, AGENT_QUEUE_SWEEP_HOUR: '09' });
    expect(calls()).toBe(1);
    // another day
    writeFileSync(join(root, 'sweep-ran-on'), '2000-01-01\n');
    await tick({ ...env, AGENT_QUEUE_SWEEP_HOUR: '23' });
    expect(calls()).toBe(2);
  });

  it('does nothing without FLY_API_TOKEN', async () => {
    stubNode('exit 0');
    await tick({ AGENT_QUEUE_SWEEP_HOUR: '05', FLY_API_TOKEN: '' });
    await sleep(200);
    expect(calls()).toBe(0);
    expect(read('notes')).toBe('');
    expect(read('sweep-ran-on')).toBe('');
  });

  it('passes the token to the command alone, never to other children', async () => {
    stubNode('exit 0');
    await tick({ FLY_API_TOKEN: TOKEN, AGENT_QUEUE_SWEEP_HOUR: '05' });
    expect(read('node.env')).toContain(`FLY_API_TOKEN=${TOKEN}`);
    expect(read('node.env')).toContain(`AGENT_QUEUE_HOME=${root}`);
    expect(read('sibling.env')).not.toMatch(/FLY_API_TOKEN|fly-secret-token/);
  });

  it('signs the pull request reads with a read-only app token, else none', async () => {
    stubNode('exit 0');
    await tick({ FLY_API_TOKEN: TOKEN, AGENT_QUEUE_SWEEP_HOUR: '05' }, MINTED);
    expect(read('node.env')).toContain('PLATFORM_GITHUB_TOKEN=gh-read-token');
    expect(read('sibling.env')).not.toContain('gh-read-token');
    expect(read('notes')).not.toContain('anonymous');
    writeFileSync(join(root, 'sweep-ran-on'), '2000-01-01\n');
    await tick({ FLY_API_TOKEN: TOKEN, AGENT_QUEUE_SWEEP_HOUR: '05' });
    expect(read('node.env')).toContain('PLATFORM_GITHUB_TOKEN=\n');
    expect(read('node.env')).not.toContain('gh-read-token');
    expect(read('notes')).toContain(
      'warn: sweep: the pull request reads go anonymous'
    );
    expect(existsSync(join(root, 'github-app.sweep.err'))).toBe(false);
  });

  it('warns about a failed run once, and clears it', async () => {
    stubNode('exit 3');
    const env = { FLY_API_TOKEN: TOKEN, AGENT_QUEUE_SWEEP_HOUR: '05' };
    await tick(env);
    expect(read('sweep-failed')).toBe('cdwr agent sweep failed (3)\n');
    expect(read('records')).toBe('');
    // the same day: no new run, the failure is warned and removed
    await tick(env);
    expect(read('records')).toBe('warn  sweep: cdwr agent sweep failed (3)\n');
    expect(read('notes')).toContain('warn: sweep: cdwr agent sweep failed (3)');
    expect(read('notices')).toBe(
      'action sweep Sweep: cdwr agent sweep failed (3)\n'
    );
    expect(existsSync(join(root, 'sweep-failed'))).toBe(false);
    expect(calls()).toBe(1);
  });

  it('sends one action notice for the new keys', async () => {
    stubSweep('{"new":["orphan-app:cdwr-cms-pr-7","pending-app:x"]}');
    await tick({ FLY_API_TOKEN: TOKEN, AGENT_QUEUE_SWEEP_HOUR: '05' });
    expect(read('notices')).toBe(
      'action sweep Sweep: 2 new: orphan-app:cdwr-cms-pr-7, pending-app:x\n'
    );
  });

  it('sends no notice when nothing is new', async () => {
    stubSweep('{"new":[]}');
    await tick({ FLY_API_TOKEN: TOKEN, AGENT_QUEUE_SWEEP_HOUR: '05' });
    expect(calls()).toBe(1);
    expect(read('notices')).toBe('');
  });

  it('lists the first five new keys, then an ellipsis', async () => {
    stubSweep('{"new":["k1","k2","k3","k4","k5","k6","k7"]}');
    await tick({ FLY_API_TOKEN: TOKEN, AGENT_QUEUE_SWEEP_HOUR: '05' });
    expect(read('notices')).toBe(
      'action sweep Sweep: 7 new: k1, k2, k3, k4, k5, …\n'
    );
  });
});

describe('run.sh notice', () => {
  let root: string;
  let repo: string;
  const notice = SCRIPT.match(/^notice\(\) \{\n[\s\S]*?\n\}\n/m)?.[0] ?? '';

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'notice-'));
    repo = realpathSync(mkdtempSync(join(tmpdir(), 'notice-repo-')));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  });

  const run = (call: string) =>
    spawnSync(
      'zsh',
      ['-c', [`HOME_DIR="${root}"; REPO="${repo}"`, notice, call].join('\n')],
      { encoding: 'utf8', env: { PATH: process.env['PATH'] ?? '', HOME: root } }
    );

  it('is found in run.sh, with no notify and no fallback hook', () => {
    expect(notice).toContain('notice() {');
    expect(SCRIPT).not.toMatch(/^notify\(\) \{/m);
    expect(SCRIPT).not.toContain('notify-slack.sh');
    // The dial is only ever written; every mention is a tmp write, its mv or an rm
    const WRITES = [
      /> "\$HOME_DIR\/notify-(?:level|mute-until)\.tmp"/g,
      /mv "\$HOME_DIR\/notify-(?:level|mute-until)\.tmp" "\$HOME_DIR\/notify-(?:level|mute-until)"/g,
      /rm -f "\$HOME_DIR\/notify-mute-until"/g
    ];
    const mentions = SCRIPT.split('\n').filter((l) =>
      /notify-(level|mute-until)/.test(l)
    );
    expect(mentions.length).toBeGreaterThan(0);
    for (const line of mentions) {
      const rest = WRITES.reduce((l, w) => l.replace(w, ''), line);
      expect(rest).not.toMatch(/notify-(level|mute-until)/);
    }
    expect(SCRIPT).not.toMatch(/\bnotify "/);
  });

  it('runs notify.sh from the repo with the level, source and message', () => {
    writeFileSync(
      join(root, 'notify.sh'),
      `#!/bin/sh\necho "$PWD $@" >> "${root}/calls"\n`
    );
    chmodSync(join(root, 'notify.sh'), 0o755);
    const r = run(
      'notice urgent scheduler "Agent queue: it broke"; print -r -- "rc=$?"'
    );
    expect(r.stdout.trim()).toBe('rc=0');
    expect(readFileSync(join(root, 'calls'), 'utf8')).toBe(
      `${repo} --level urgent --source scheduler Agent queue: it broke\n`
    );
  });

  it('returns 0 when notify.sh fails', () => {
    writeFileSync(join(root, 'notify.sh'), '#!/bin/sh\nexit 4\n');
    chmodSync(join(root, 'notify.sh'), 0o755);
    expect(
      run('notice info watch "x"; print -r -- "rc=$?"').stdout.trim()
    ).toBe('rc=0');
  });

  it('does nothing without an executable notify.sh', () => {
    writeFileSync(join(root, 'notify.sh'), '#!/bin/sh\necho ran >> calls\n');
    const r = run('notice action plan "x"; print -r -- "rc=$?"');
    expect(r.stdout.trim()).toBe('rc=0');
    expect(existsSync(join(root, 'calls'))).toBe(false);
  });
});

describe('run.sh notice drain', () => {
  it('drains the spool every tick, before the platform and paused exits, never on --check', () => {
    const drain = SCRIPT.indexOf('notices_drain "$HOME_DIR"');
    expect(drain).toBeGreaterThan(
      SCRIPT.indexOf('telemetry_env_search "$REPO"')
    );
    expect(drain).toBeLessThan(SCRIPT.indexOf('if $platform; then\n'));
    expect(drain).toBeLessThan(SCRIPT.indexOf('if $paused; then\n'));
    expect(SCRIPT).toContain('$check || notices_drain "$HOME_DIR" || true');
    expect(SCRIPT.match(/notices_drain "\$HOME_DIR"/g)).toHaveLength(1);
  });
});

describe('queue scripts under zsh', () => {
  const dirs = ['../../../agent-queue/', '../../../../../apps/agent-host/'];
  const scripts = dirs.flatMap((dir) => {
    const path = fileURLToPath(new URL(dir, import.meta.url));
    return readdirSync(path)
      .filter((name) => name.endsWith('.sh'))
      .map((name) => join(path, name));
  });

  // zsh passes an unquoted ${name:+a b} as one word, never two; split it into one expansion per word
  const unquotedMultiWord = (line: string) =>
    !line.trimStart().startsWith('#') &&
    [...line.matchAll(/\$\{\w+:\+([^}]*)\}/g)].some(
      (m) =>
        /\s/.test(m[1]) &&
        (line.slice(0, m.index).match(/(?<!\\)"/g) ?? []).length % 2 === 0
    );

  it('has no unquoted ${name:+…} of more than one word', () => {
    const hits = scripts.flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, i) =>
          unquotedMultiWord(line) ? [`${file}:${i + 1}`] : []
        )
    );
    expect(hits).toEqual([]);
  });

  it('tells an unquoted multi-word expansion from a quoted or single-word one', () => {
    expect(unquotedMultiWord('cmd ${f:+--own "$f"} x')).toBe(true);
    expect(unquotedMultiWord('cmd ${M:+"Write(a)" "Edit(a)"}')).toBe(true);
    expect(unquotedMultiWord('cmd ${M:+"Write(a)"} ${M:+"Edit(a)"}')).toBe(
      false
    );
    expect(unquotedMultiWord('note "a${why:+ ($why)}"')).toBe(false);
    expect(unquotedMultiWord('# ${f:+--own "$f"}')).toBe(false);
  });

  describe('array option pattern', () => {
    requireTools('zsh');

    it('splits into two words', () => {
      const r = spawnSync(
        'zsh',
        [
          '-c',
          'f=/x; a=(); [[ -n "$f" ]] && a=(--own "$f"); printf "%s\\n" "${a[@]}"'
        ],
        { encoding: 'utf8' }
      );
      expect(r.stdout.trim().split('\n')).toEqual(['--own', '/x']);
    });
  });
});
