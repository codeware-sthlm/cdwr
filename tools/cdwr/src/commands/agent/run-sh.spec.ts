import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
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

// The deploy watch is sourced from deploy-watch.sh: its gh calls are run.sh's too
const DEPLOY_WATCH = readFileSync(
  fileURLToPath(
    new URL('../../../agent-queue/deploy-watch.sh', import.meta.url)
  ),
  'utf8'
);

// The Sentry triage run is sourced from triage.sh, with its own claude call
const TRIAGE = readFileSync(
  fileURLToPath(new URL('../../../agent-queue/triage.sh', import.meta.url)),
  'utf8'
);

// The apply list is sourced from apply.sh
const APPLY = readFileSync(
  fileURLToPath(new URL('../../../agent-queue/apply.sh', import.meta.url)),
  'utf8'
);

// The daily runs (suggest, devlog and review) are sourced from daily.sh, with their own claude calls
const DAILY = readFileSync(
  fileURLToPath(new URL('../../../agent-queue/daily.sh', import.meta.url)),
  'utf8'
);

// The idea, refine, draft and chat passes are sourced from desk.sh
const DESK = readFileSync(
  fileURLToPath(new URL('../../../agent-queue/desk.sh', import.meta.url)),
  'utf8'
);

// The platform step and the motion watch are sourced from platform.sh
const PLATFORM = readFileSync(
  fileURLToPath(new URL('../../../agent-queue/platform.sh', import.meta.url)),
  'utf8'
);

// run.sh and every file it sources: the whole script's rules (what the scheduler may do) read this
const SOURCES = [
  'run.sh',
  'checkin.sh',
  'telemetry.sh',
  'plan-usage.sh',
  'github-app.sh',
  'lib.sh',
  'waits.sh',
  'deploy-watch.sh',
  'triage.sh',
  'apply.sh',
  'daily.sh',
  'desk.sh',
  'platform.sh'
]
  .map((name) =>
    readFileSync(
      fileURLToPath(new URL(`../../../agent-queue/${name}`, import.meta.url)),
      'utf8'
    )
  )
  .join('\n');

const READS = [
  /^gh pr list /,
  /^gh api graphql -f query="\$PR_QUERY" /,
  // waits.sh gh_query: its one caller reads the parked waits' PRs
  /^gh api graphql -f query="\$1"/,
  // The apply list's reads: the production deploy of a merge commit, the files a PR added
  /^gh api "repos\/codeware-sthlm\/cdwr\/actions\/workflows\/fly-deployment\.yml\/runs\?head_sha=\$1&per_page=5" /,
  /^gh api --paginate "repos\/codeware-sthlm\/cdwr\/pulls\/\$pr\/files" /,
  // read_deploy: the push runs of a merge commit (one list), the deploy's jobs and annotations
  /^gh api "repos\/codeware-sthlm\/cdwr\/(actions\/(runs\?head_sha=|runs\/\$rid\/jobs\?per_page=100)|check-runs\/\$job\/annotations)/,
  // later_deploy: the successful push deploys on main since a merge
  /^gh api "repos\/codeware-sthlm\/cdwr\/actions\/workflows\/fly-deployment\.yml\/runs\?branch=main&event=push&status=success&created=%3E%3D\$merged&per_page=100" /,
  // later_builds: the push runs on main since a merge of a workflow whose image build failed
  /^gh api "repos\/codeware-sthlm\/cdwr\/actions\/workflows\/\$file\/runs\?branch=main&event=push&created=%3E%3D\$merged&per_page=100" /,
  // open_revert: the PR's commit count and files
  /^gh api "repos\/codeware-sthlm\/cdwr\/pulls\/\$pr" --jq '\.commits' /,
  /^gh api --paginate "repos\/codeware-sthlm\/cdwr\/pulls\/\$pr\/files\?per_page=100" /,
  // implement_drift: the state and end time of the session ticket's PR
  /^gh pr view "\$pr" --repo codeware-sthlm\/cdwr --json state,mergedAt,closedAt,headRefName /,
  /^gh pr list --repo codeware-sthlm\/cdwr --state open --json number,headRefName --limit 100 /,
  // watch_prs: main's branch rules, for the paths a PR needs Håkan's review on
  // and desk_pr_check's, for a merge
  /^gh api '?repos\/codeware-sthlm\/cdwr\/rules\/branches\/main(\?per_page=100)?'?( 2>\/dev\/null)?\)/,
  // run_attempt: a run's attempt and status, before and after a desk rerun
  /^gh api "repos\/codeware-sthlm\/cdwr\/actions\/runs\/\$1" --jq /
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

const RUN_ATTEMPT =
  SCRIPT.match(/^run_attempt\(\) \{\n[\s\S]*?\n\}\n/m)?.[0] ?? '';

const DESK_PR_CHECK =
  SCRIPT.match(/^desk_pr_check\(\) \{\n[\s\S]*?\n\}\n/m)?.[0] ?? '';

// The revert PR (a failed health check after a self-merge) is the one more write: it is opened as the
// app, after app_session, from open_revert
const OPEN_REVERT =
  DEPLOY_WATCH.match(/^open_revert\(\) \{\n[\s\S]*?\n\}\n/m)?.[0] ?? '';

const ghCalls = (text: string) =>
  text
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .flatMap((line) => line.match(/\bgh\s.*/g) ?? []);

describe('run.sh', () => {
  const calls = ghCalls(
    SOURCES.replace(DESK_PR_ACT, '')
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
      'gh api graphql -f query="$ENQUEUE" -f id="$id" -f oid="$oid" 2>&1)" && return 0 ;;',
      'gh api -X POST "repos/codeware-sthlm/cdwr/actions/runs/$run/rerun-failed-jobs" --include 2>&1)"; then'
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
    expect(SOURCES.match(/\bgh pr create\b/g)).toHaveLength(1);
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
    expect(SOURCES.match(/\brequested_reviewers\b/g)).toHaveLength(1);
    expect(SOURCES.split('"$ENQUEUE"')).toHaveLength(2);
  });

  // The suggest session reads review threads through the read-only wrapper, never raw GraphQL
  it('allows the suggest session no raw gh api', () => {
    expect(DAILY).toContain(
      '"Bash(tools/cdwr/agent-queue/gh-review.sh threads *)"'
    );
    expect(SOURCES).not.toContain('Bash(gh api');
  });

  // Tool search hides the Linear tools from a run limited by --tools
  it('runs claude without tool search', () => {
    expect(SCRIPT).toMatch(
      /^\s*"\$\{claude_env\[@\]\}" ENABLE_TOOL_SEARCH=false "\$\{claude_launch\[@\]\}" -p /m
    );
    // The plan-only, suggest, devlog, review, refine, draft and triage runs all go through the launcher
    const both = `${SCRIPT}\n${TRIAGE}\n${DAILY}`;
    expect(
      both.match(/ENABLE_TOOL_SEARCH=false "\$\{claude_launch\[@\]\}" -p /g)
    ).toHaveLength(7);
    expect(both).not.toMatch(/ENABLE_TOOL_SEARCH=false claude /);
    expect(both).not.toMatch(/^\s*claude -p /m);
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
    const stamp = SCRIPT.search(/^stamp_age\(\) \{/m);
    expect(stamp).toBeGreaterThan(0);
    expect(stamp).toBeLessThan(paused);
    // daily.sh holds the gate, sourced above the paused block
    const daily = SCRIPT.indexOf('\nsource "${0:A:h}/daily.sh"\n');
    expect(daily).toBeGreaterThan(0);
    expect(daily).toBeLessThan(paused);
    for (const fn of ['devlog_gate', 'devlog_next', 'suggest_next']) {
      expect(DAILY).toMatch(new RegExp(`^${fn}\\(\\) \\{`, 'm'));
    }
  });

  // plan_pick leaves planned tickets out (watch.jq.spec); run.sh reads what it needs
  it('leaves planned tickets out of the plan-only selection', () => {
    expect(SCRIPT).toContain('| plan_pick($now; $session; $other)');
    expect(SCRIPT).toMatch(
      /identifier\n\s+description\n\s+priority\n\s+createdAt\n\s+state \{ type \}\n\s+labels \{ nodes \{ name \} \}\n\s+inverseRelations/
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

  // A live session holds only the ticket it claimed; the run claims its own before it starts
  describe('planning beside a live /work-queue session', () => {
    const plan = SCRIPT.slice(
      SCRIPT.indexOf('if $check; then\n  print -r -- "triage: $(triage_gate)"')
    );

    it('holds the tick only while the session state is unread, with a note', () => {
      const line =
        'hold="$(session_hold)"; [[ -n "$hold" ]] && { note "$hold"; exit 0; }';
      const at = plan.indexOf(line);
      expect(at).toBeGreaterThan(0);
      expect(at).toBeLessThan(plan.indexOf('to_main planning'));
    });

    // Held tickets never starve the idle runs: nothing to pick is an idle tick
    it('goes idle, naming the hold, when every ready ticket is held', () => {
      const gate = SCRIPT.indexOf('if [[ -z "$ready" ]]; then');
      expect(SCRIPT.indexOf('ready="$plan_ticket"\n')).toBeGreaterThan(0);
      expect(SCRIPT.indexOf('ready="$plan_ticket"\n')).toBeLessThan(gate);
      const idle = SCRIPT.slice(gate, SCRIPT.indexOf('\nfi\n', gate));
      expect(idle).toContain('note "plan hold: $plan_held"');
      // --check names the hold in its last line, which status reads
      expect(idle).toContain(
        'echo "idle: nothing to plan${plan_held:+, every ready ticket is held ($plan_held)}"; exit 0'
      );
    });

    it('prints its pick as the last --check line', () => {
      const check = plan.slice(0, plan.indexOf('\nfi\n'));
      const hold = check.indexOf(
        'hold="$(session_hold)"; [[ -n "$hold" ]] && { print -r -- "$hold"; exit 0; }'
      );
      expect(hold).toBeGreaterThan(0);
      expect(hold).toBeLessThan(
        check.indexOf('echo "would plan $plan_ticket"')
      );
    });

    it('claims after moving to main and launches with the ticket and the claim', () => {
      const claim = plan.indexOf(
        'holder="$(plan_claim "$plan_ticket" "$plan_claim_id")"'
      );
      expect(claim).toBeGreaterThan(plan.indexOf('to_main planning'));
      expect(claim).toBeLessThan(plan.indexOf('"${claude_launch[@]}" -p'));
      expect(plan).toContain(
        '-p "/work-queue unattended once plan-only ticket=$plan_ticket claim=$plan_claim_id"'
      );
      // Released when another holder won, and after the run, before the outcome is read
      const lost = plan.indexOf(
        'if (( crc == 1 )); then\n  plan_release "$plan_ticket" "$plan_claim_id"'
      );
      expect(lost).toBeGreaterThan(claim);
      const outcome = plan.indexOf('run_outcome "a planning run"');
      const release = plan.indexOf(
        'plan_release "$plan_ticket" "$plan_claim_id" ||',
        outcome
      );
      expect(release).toBeGreaterThan(outcome);
      expect(release).toBeLessThan(plan.indexOf("read -r -d '' PLANNED"));
    });

    it('turns a ticket a session took while planning into a skip', () => {
      const tail = plan.slice(plan.indexOf("read -r -d '' PLANNED"));
      const skip = tail.indexOf(
        'note "skip: $plan_ticket taken by a session while planning"'
      );
      expect(skip).toBeGreaterThan(0);
      expect(skip).toBeLessThan(tail.indexOf('note "fail: planned nothing'));
    });

    // plan_claim and plan_release against a fake Linear that keeps one description in a file
    describe('the planning claim', () => {
      const fns = [
        'plan_claim_read() {',
        'plan_label() {',
        'plan_claim() {',
        'plan_release() {'
      ]
        .map((f) =>
          SCRIPT.slice(
            SCRIPT.indexOf(f),
            SCRIPT.indexOf('\n}\n', SCRIPT.indexOf(f)) + 3
          )
        )
        .join('');
      const queries = SCRIPT.slice(
        SCRIPT.indexOf("read -r -d '' CLAIM_READ"),
        SCRIPT.indexOf('plan_host=')
      );
      const watchDir = fileURLToPath(
        new URL('../../../agent-queue', import.meta.url)
      );
      const run = (
        description: string,
        script: string,
        refuse = false,
        label = 'agent:ready'
      ) => {
        const dir = mkdtempSync(join(tmpdir(), 'plan-claim-'));
        writeFileSync(join(dir, 'd'), description);
        const fake = `
          linear() {
            if [[ "$1" == mutation* ]]; then
              ${refuse ? 'print -r -- \'{"data":{"issueUpdate":{"success":false}}}\'; return 0' : ''}
              jq -j '.d' <<<"$2" > ${dir}/d; print -r -- '{"data":{"issueUpdate":{"success":true}}}'
            else
              jq -n --rawfile d ${dir}/d '{data: {issue: {id: "u", identifier: "COD-1", description: $d, labels: {nodes: [{name: "${label}"}]}}}}'
            fi
          }
          watch() { jq -L ${watchDir} "$@"; }
          plan_host=mac
        `;
        const out = spawnSync(
          'zsh',
          ['-c', `${queries}\n${fake}\n${fns}\n${script}`],
          {
            encoding: 'utf8'
          }
        );
        const after = readFileSync(join(dir, 'd'), 'utf8');
        rmSync(dir, { recursive: true, force: true });
        return { out, after };
      };

      it('appends its line to an unclaimed ticket and reads it back', () => {
        const { out, after } = run(
          'Report.',
          'plan_claim COD-1 plan-mac.1; print "rc=$?"'
        );
        expect(out.stdout).toContain('rc=0');
        expect(after).toMatch(
          /^Report\.\n\n\*\*Claim:\*\* plan-mac.1 · `plan-only on mac` · \d{4}-\d\d-\d\dT\d\d:\d\dZ$/
        );
      });

      it('leaves a ticket another holder claimed alone and names the holder', () => {
        const d = 'Report.\n\n**Claim:** bc765212 · `/x` · 2026-12-22T17:00Z';
        const { out, after } = run(
          d,
          'plan_claim COD-1 plan-mac.1; print "rc=$?"'
        );
        expect(out.stdout).toContain('bc765212');
        expect(out.stdout).toContain('rc=1');
        expect(after).toBe(d);
      });

      it('says Linear failed when the write is refused', () => {
        const { out } = run(
          'Report.',
          'plan_claim COD-1 plan-mac.1; print "rc=$?"',
          true
        );
        expect(out.stdout).toContain('rc=2');
      });

      it('removes only its own line, and nothing when it is gone', () => {
        const mine =
          'Report.\n\n## Plan\n\nx\n\n**Claim:** plan-mac.1 · `plan-only on mac` · 2026-12-22T17:00Z\n';
        expect(run(mine, 'plan_release COD-1 plan-mac.1').after).toBe(
          'Report.\n\n## Plan\n\nx\n'
        );
        const theirs =
          'Report.\n\n**Claim:** bc765212 · `/x` · 2026-12-22T17:00Z';
        expect(run(theirs, 'plan_release COD-1 plan-mac.').after).toBe(theirs);
      });

      // Blank-line runs in a plan are its own; a release never rewrites them
      it('leaves the rest of the description as written', () => {
        const plan = 'Report.\n\n\n\n```\na\n\n\nb\n```';
        const out = run(plan, 'plan_release COD-1 plan-mac.1');
        expect(out.after).toBe(plan);
      });

      it.each([['agent:planned'], ['agent:needs-input']])(
        'backs off a ticket that moved to %s',
        (label) => {
          const { out, after } = run(
            'Report.',
            'plan_claim COD-1 plan-mac.1; print "rc=$?"',
            false,
            label
          );
          expect(out.stdout).toContain(label);
          expect(out.stdout).toContain('rc=1');
          expect(after).toBe('Report.');
        }
      );

      it('backs off a ticket a session marked agent:working', () => {
        const { out, after } = run(
          'Report.',
          'plan_claim COD-1 plan-mac.1; print "rc=$?"',
          false,
          'agent:working'
        );
        expect(out.stdout).toContain('a session');
        expect(out.stdout).toContain('rc=1');
        expect(after).toBe('Report.');
      });
    });

    // An unread state waits a tick rather than racing a session; a live one holds only its ticket
    it.each([
      ['{"state":"alive"}', ''],
      ['{"state":"waiting"}', ''],
      ['{"state":"unread"}', 'the session state is unread'],
      ['{"state":"stopped"}', ''],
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
        `'include "watch"; include "guard"; [ .[] | select(.kind != "implement") ] | session_state($now)'`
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

  it('skips a not-planned line only when Linear confirms the race', () => {
    const tail = SCRIPT.slice(SCRIPT.indexOf("read -r -d '' PLANNED"));
    const confirm = tail.indexOf('plan_label "$node" >/dev/null || raced=true');
    expect(confirm).toBeGreaterThan(0);
    expect(tail).toContain('"$holder" != "$plan_claim_id" ]] && raced=true');
    expect(confirm).toBeLessThan(
      tail.indexOf('elif (( rc == 0 && planned == 0 )) && $raced; then')
    );
  });

  it('pauses the queue when a planning run was denied an MCP tool', () => {
    const tail = SCRIPT.slice(SCRIPT.indexOf("read -r -d '' PLANNED"));
    expect(tail).toContain(
      `'[.permission_denials[]? | .tool_name | select(startswith("mcp__"))] | unique | join(", ")'`
    );
    const denied = tail.indexOf(
      'if (( planned == 0 )) && [[ "$outcome" != limited && -n "$denied" ]]; then'
    );
    expect(denied).toBeGreaterThan(0);
    expect(tail.slice(denied, tail.indexOf('elif', denied))).toContain(
      ': > "$HOME_DIR/paused"'
    );
    // Checked before the not-planned skip
    expect(denied).toBeLessThan(
      tail.indexOf('elif (( rc == 0 && planned == 0 )) && $raced; then')
    );
  });

  it('pauses the queue when planning the same ticket failed twice in a row', () => {
    const strike = SCRIPT.slice(SCRIPT.indexOf('plan_strike() {'));
    expect(strike).toMatch(
      /== "\$plan_ticket" \]\]; then\n\s+: > "\$HOME_DIR\/paused"/
    );
    expect(strike).toContain(
      'print -r -- "$plan_ticket" > "$HOME_DIR/plan-failed"'
    );
    // A capped or crashed run strikes too, and a clean run that planned nothing
    expect(strike).toContain(
      '[[ "$outcome" == (cap|failed) ]] && { plan_strike || true; }'
    );
    const tail = SCRIPT.slice(SCRIPT.indexOf("read -r -d '' PLANNED"));
    expect(tail).toContain(
      'if plan_strike; then\n      note "fail: planned nothing'
    );
    expect(tail).toContain(
      '(( planned > 0 )) && rm -f "$HOME_DIR/plan-failed"'
    );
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

  // The deploy watch lives in deploy-watch.sh, installed beside run.sh
  it('sources the deploy watch from deploy-watch.sh', () => {
    expect(SCRIPT).toContain('source "${0:A:h}/deploy-watch.sh"');
  });

  // The Sentry triage run lives in triage.sh, sourced after the deploy watch
  it('sources the triage run from triage.sh', () => {
    expect(SCRIPT).toContain(
      'source "${0:A:h}/deploy-watch.sh"\nsource "${0:A:h}/triage.sh"\n'
    );
    // A copy left in run.sh would win at runtime: it is defined after the source line
    expect(SCRIPT).not.toMatch(
      /^triage_(gate|save|take_requests|fetch|unstamp|miss|run)\(\) \{/m
    );
  });

  // The apply list lives in apply.sh, sourced after the triage run
  it('sources the apply list from apply.sh', () => {
    expect(SCRIPT).toContain(
      'source "${0:A:h}/triage.sh"\nsource "${0:A:h}/apply.sh"\n'
    );
    // A copy left in run.sh would win at runtime: it is defined after the source line
    expect(SCRIPT).not.toMatch(
      /^apply_(app|secret_argv|secret_key|argv|cdwr|deploy_state|self_deploy|nuc|item|tick|list|save|lists)\(\) \{/m
    );
    expect(SCRIPT).not.toMatch(/^APPLY_WAIT_SECS=/m);
  });

  // The daily runs live in daily.sh, sourced after the apply list
  it('sources the suggest, devlog and review runs from daily.sh', () => {
    expect(SCRIPT).toContain(
      'source "${0:A:h}/apply.sh"\nsource "${0:A:h}/daily.sh"\n'
    );
    // A copy left in run.sh would win at runtime: it is defined after the source line
    expect(SCRIPT).not.toMatch(
      /^(suggested_line|devlog_line|review_line|devlog_gate|devlog_next|suggest_next|with_deadline|suggest_gate_pre|suggest_gate|review_gate|review_own_line|suggest_run|devlog_run|own_read|flow_pages|flow_read|review_notice|review_run|refine_gate|refine_hold|refine_tickets|refine_run)\(\) \{/m
    );
    expect(SCRIPT).not.toMatch(
      /^read -r -d '' (IDEAS(_MADE)?|REFINE_TICKETS) /m
    );
  });

  // The idea, refine, draft and chat passes live in desk.sh, sourced right after daily.sh
  it('sources the idea, refine, draft and chat passes from desk.sh', () => {
    expect(SCRIPT).toContain(
      'source "${0:A:h}/daily.sh"\nsource "${0:A:h}/desk.sh"\n'
    );
    // A copy left in run.sh would win at runtime: it is defined after the source line
    const functions = [
      'idea_pass',
      'desk_open_why',
      'ready_pass',
      'dismiss_pass',
      'sentry_dismiss_pass',
      'sentry_wake_pass',
      'sentry_wake_activity',
      'refine_read',
      'refine_pass',
      'draft_why',
      'draft_settle',
      'draft_activity',
      'draft_pass',
      'chat_pass'
    ];
    for (const name of functions) {
      expect(SCRIPT).not.toMatch(new RegExp(`^${name}\\(\\) \\{`, 'm'));
      expect(DESK).toMatch(new RegExp(`^${name}\\(\\) \\{`, 'm'));
    }
    const queries = [
      'IDEA_READ',
      'SENTRY_WAKE_READ',
      'REFINE_READ',
      'REFINE_ISSUE',
      'REFINE_PARENT',
      'REFINE_DUPLICATE',
      'DRAFT_READ',
      'DRAFT_COMMENT',
      'DRAFT_DESCRIPTION',
      'DRAFT_PART',
      'CHAT_READ',
      'CHAT_CREATE'
    ];
    for (const name of queries) {
      expect(SCRIPT).not.toMatch(new RegExp(`^read -r -d '' ${name} <<`, 'm'));
      expect(DESK).toMatch(new RegExp(`^read -r -d '' ${name} <<`, 'm'));
    }
  });

  // The platform step and the motion watch live in platform.sh, sourced where they used to sit:
  // run.sh calls them before it sources lib.sh and the rest
  it('sources the platform step and the motion watch from platform.sh', () => {
    expect(SCRIPT).toContain('\nsource "${0:A:h}/platform.sh"\n');
    expect(SCRIPT.indexOf('source "${0:A:h}/platform.sh"')).toBeLessThan(
      SCRIPT.indexOf('\nmotion_watch\n')
    );
    expect(SCRIPT).not.toMatch(
      /^(platform_(warn|due|move)|record_platform|motion_(now|read|watch))\(\) \{/m
    );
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
describe('the usage hold on the job line and --check', () => {
  const LIB = fileURLToPath(
    new URL('../../../agent-queue/lib.sh', import.meta.url)
  );
  const peek = (windows: unknown) => {
    const dir = mkdtempSync(join(tmpdir(), 'usage-peek-'));
    if (windows !== null)
      writeFileSync(join(dir, 'plan-windows.json'), JSON.stringify(windows));
    const out = spawnSync(
      'zsh',
      ['-c', `HOME_DIR='${dir}'; source '${LIB}'; usage_peek`],
      { encoding: 'utf8' }
    );
    const state = existsSync(join(dir, 'usage-hold'));
    rmSync(dir, { recursive: true, force: true });
    return { out: out.stdout.trim(), state };
  };
  const at = (minutesAgo: number) =>
    new Date(Date.now() - minutesAgo * 60_000).toISOString();
  const windows = (five: number, seven: number, projected = seven) => ({
    five_hour: { start: at(60), sampledAt: at(0), used: five, projected: five },
    seven_day: {
      start: at(2 * 24 * 60),
      sampledAt: at(0),
      used: seven,
      projected
    }
  });

  it('names the background group and its figure', () => {
    expect(peek(windows(10, 50, 92)).out).toBe(
      'background, 7-day projected 92%'
    );
  });

  it('names everything when a window is used up', () => {
    expect(peek(windows(10, 100)).out).toBe('all, 7-day used 100%');
  });

  it('says nothing when nothing is held, and never writes the hold file', () => {
    const r = peek(windows(10, 50, 40));
    expect(r.out).toBe('');
    expect(r.state).toBe(false);
    expect(peek(windows(10, 50, 92)).state).toBe(false);
  });

  it('puts the held segment before the pause on the job line, and prints usage in --check', () => {
    const job = SCRIPT.slice(SCRIPT.indexOf('queue_job_line() {'));
    expect(job.indexOf('held: $held')).toBeGreaterThan(0);
    expect(job.indexOf('held: $held')).toBeLessThan(job.indexOf('" · paused"'));
    expect(SCRIPT.match(/print -r -- "usage: \$\(usage_peek/g)).toHaveLength(2);
  });
});

describe('Linear state type filters', () => {
  const QUEUE_DIR = fileURLToPath(
    new URL('../../../agent-queue', import.meta.url)
  );
  const sources = [
    'run.sh',
    'lib.sh',
    'deploy-watch.sh',
    'triage.sh',
    'apply.sh',
    'daily.sh',
    'desk.sh',
    'platform.sh'
  ].map((name) => ({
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

  // The ready selection runs the real watch.jq's plan_pick, as run.sh calls it
  describe('the plan-only ready selection', () => {
    requireTools('jq');
    const program =
      'include "watch"; include "guard"; .data.issues.nodes | plan_pick(0; null; $other) | .ticket // ""';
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
      expect(SCRIPT).toContain('| plan_pick($now; $session; $other)');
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
          `HOME_DIR="${home}"; LOGS="${home}"; SCRATCH="${home}"; check=false; WATCH_DIR="${fileURLToPath(new URL('../../../agent-queue', import.meta.url))}"`,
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
    `${DAILY}\n${SCRIPT}`.match(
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
          `HOME_DIR="${home}"; WATCH_DIR="${WATCH_DIR}"; LOGS="${home}"; SCRATCH="${home}"`,
          'supabase_select_checked() {',
          '  print -r -- "$1 $2" >> "$HOME_DIR/selects"',
          '  local off="${2##*offset=}"',
          '  [[ -e "$HOME_DIR/fail-$1" || -e "$HOME_DIR/fail-$1-$off" ]] && return 1',
          '  if [[ -e "$HOME_DIR/rows-$1-$off" ]]; then cat "$HOME_DIR/rows-$1-$off"; elif [[ -e "$HOME_DIR/rows-$1" ]]; then cat "$HOME_DIR/rows-$1"; else print -r -- "[]"; fi',
          '}',
          'note() { print -r -- "$*" >> "$HOME_DIR/notes"; }',
          'watch() { jq -L "$WATCH_DIR" "$@"; }',
          'watch_err() { :; }',
          'notice() { print -r -- "$*" >> "$HOME_DIR/noticed"; }',
          fn('own_read'),
          fn('flow_pages'),
          fn('flow_read'),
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

  describe('flow_read', () => {
    const flow = () =>
      JSON.parse(file('flow.json') ?? 'null') as {
        since: string;
        until: string;
        windows: Record<string, { done: number }>;
        open: { ticket: string }[];
      };
    const segment = (ticket: string, phase: string, ended: string | null) => ({
      ticket,
      phase,
      started_at: new Date(Date.now() - 3_600_000).toISOString(),
      ended_at: ended,
      actor: 'agent'
    });

    it('writes the numbers from both views, 28 days back', () => {
      put('rows-flow_segments', [
        segment('COD-1', 'working', null),
        segment('COD-2', 'done', null)
      ]);
      const r = sh([`flow_read "$HOME_DIR/flow.json"; print -r -- "rc=$?"`]);
      expect(r.stdout.trim()).toBe('rc=0');
      const since = Date.parse(flow().since);
      expect(Math.abs(Date.now() - 28 * 86_400_000 - since)).toBeLessThan(
        120_000
      );
      expect(flow().windows['7d']?.done).toBe(1);
      expect(flow().open.map((o) => o.ticket)).toEqual(['COD-1']);
      const [segs, waits] = selects();
      expect(segs).toMatch(
        /^flow_segments or=\(started_at\.gte\.[\dT:Z-]+,ended_at\.gte\.[\dT:Z-]+,and\(ended_at\.is\.null,phase\.not\.in\.\(done,closed,left\)\)\)&order=started_at\.asc,ticket\.asc,phase\.asc&limit=1000&offset=0$/
      );
      expect(waits).toMatch(
        /^flow_waits or=\(started_at\.gte\.[\dT:Z-]+,ended_at\.gte\.[\dT:Z-]+,ended_at\.is\.null\)&order=started_at\.asc,ticket\.asc,reason\.asc&limit=1000&offset=0$/
      );
    });

    it('combines full pages with the next until a short one', () => {
      const full = Array.from({ length: 1000 }, (_, i) =>
        segment(`COD-${i + 10}`, 'done', null)
      );
      put('rows-flow_segments-0', full);
      put('rows-flow_segments-1000', [segment('COD-1', 'working', null)]);
      const r = sh([`flow_read "$HOME_DIR/flow.json"; print -r -- "rc=$?"`]);
      expect(r.stdout.trim()).toBe('rc=0');
      expect(flow().open.map((o) => o.ticket)).toEqual(['COD-1']);
      expect(flow().windows['28d']?.done).toBe(1000);
      expect(selects().filter((l) => l.startsWith('flow_segments'))).toEqual([
        expect.stringMatching(/&limit=1000&offset=0$/),
        expect.stringMatching(/&limit=1000&offset=1000$/)
      ]);
    });

    it.each([
      ['an empty 21st page passes', true],
      ['a 21st page with rows fails', false]
    ])(
      'reads 20 full pages: %s',
      (_, last) => {
        put(
          'rows-flow_segments',
          Array.from({ length: 1000 }, (_, i) =>
            segment(`COD-${i + 10}`, 'done', null)
          )
        );
        if (last) put('rows-flow_segments-20000', []);
        const r = sh([`flow_read "$HOME_DIR/flow.json"; print -r -- "rc=$?"`]);
        expect(r.stdout.trim()).toBe(last ? 'rc=0' : 'rc=1');
        expect(file('flow.json') === null).toBe(!last);
        const pages = selects().filter((l) => l.startsWith('flow_segments'));
        expect(pages).toHaveLength(21);
        expect(pages[20]).toMatch(/&offset=20000$/);
        // 21 reads of 1000 rows through zsh and jq pass 5 s on a busy CI runner
      },
      20000
    );

    it('returns 1 and writes no file when the second page failed', () => {
      put(
        'rows-flow_segments-0',
        Array.from({ length: 1000 }, (_, i) =>
          segment(`COD-${i + 10}`, 'done', null)
        )
      );
      writeFileSync(join(home, 'fail-flow_segments-1000'), '');
      const r = sh([`flow_read "$HOME_DIR/flow.json"; print -r -- "rc=$?"`]);
      expect(r.stdout.trim()).toBe('rc=1');
      expect(file('flow.json')).toBeNull();
    });

    it.each(['flow_segments', 'flow_waits'])(
      'returns 1 and writes no file when the %s read failed',
      (table) => {
        writeFileSync(join(home, 'flow.json'), 'stale');
        writeFileSync(join(home, `fail-${table}`), '');
        const r = sh([`flow_read "$HOME_DIR/flow.json"; print -r -- "rc=$?"`]);
        expect(r.stdout.trim()).toBe('rc=1');
        expect(file('flow.json')).toBeNull();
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
    const body = DAILY.slice(DAILY.indexOf('review_run() {'));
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
  const code = SOURCES.split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');
  const exit = SCRIPT.slice(SCRIPT.indexOf('on_exit() {'));
  const fn = (name: string) =>
    `${DESK}\n${SCRIPT}`.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  const fnApply = (name: string) =>
    APPLY.match(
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

  // The scheduler's Linear writes: the watch marks a ticket whose PR merged (Next line, agent:review when merged outside review, Done),
  // a parent whose agent split finished is closed with a comment, a split's next part is labelled
  // agent:ready with a comment, the apply list ticks its items in the PR-ready comment, and a drop
  // strikes an item there, answers a reply and clears agent:review. Nothing else. The last mutation
  // is GitHub's, the desk's merge (ENQUEUE). chat_pass files a ticket (CHAT_CREATE). Planning claims
  // a ready ticket and removes the claim line (CLAIM_WRITE, the description only). refine_pass
  // re-parents a ticket (REFINE_PARENT) and relates a duplicate (REFINE_DUPLICATE). draft_pass posts a
  // comment (DRAFT_COMMENT), replaces a description (DRAFT_DESCRIPTION) and creates a split's parts
  // (DRAFT_PART). chat_edit_pass changes one field of a ticket (CHAT_EDIT_WRITE).
  it('holds exactly seventeen Linear mutations, each in its named query', () => {
    expect(code.match(/mutation\b/gi)).toHaveLength(17);
    expect(gql('CHAT_EDIT_WRITE')).toMatch(/^mutation\(/);
    expect(gql('CHAT_EDIT_WRITE')).toContain(
      'issueUpdate(id: $id, input: $input)'
    );
    expect(gql('DRAFT_COMMENT')).toMatch(/^mutation\(/);
    expect(gql('DRAFT_COMMENT')).toContain('commentCreate(');
    expect(gql('DRAFT_DESCRIPTION')).toMatch(/^mutation\(/);
    expect(gql('DRAFT_DESCRIPTION')).toContain(
      'issueUpdate(id: $id, input: { description: $description })'
    );
    expect(gql('DRAFT_PART')).toMatch(/^mutation\(/);
    expect(gql('DRAFT_PART')).toContain('issueCreate(');
    expect(gql('DRAFT_PART')).toContain('parentId: $parent');
    expect(gql('REFINE_PARENT')).toMatch(/^mutation\(/);
    expect(gql('REFINE_PARENT')).toContain(
      'issueUpdate(id: $id, input: { parentId: $parent })'
    );
    expect(gql('REFINE_DUPLICATE')).toMatch(/^mutation\(/);
    expect(gql('REFINE_DUPLICATE')).toContain('issueRelationCreate(');
    expect(gql('CLAIM_WRITE')).toMatch(
      /^mutation\(\$id: String!, \$d: String!\) \{ issueUpdate\(id: \$id, input: \{ description: \$d \}\)/
    );
    expect(gql('CHAT_CREATE')).toMatch(/^mutation\(/);
    expect(gql('CHAT_CREATE')).toContain('issueCreate(');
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
    expect(gql('MARK_MERGED')).toMatch(/^mutation\(/);
    expect(gql('MARK_MERGED')).toContain('issueUpdate(id: $id, input: $input)');
    expect(gql('CLOSE_PARENT')).toMatch(/^mutation\(/);
    expect(gql('CLOSE_PARENT')).toContain(
      'issueUpdate(id: $id, input: { stateId: $state })'
    );
    expect(gql('CLOSE_COMMENT')).toMatch(/^mutation\(/);
    expect(gql('CLOSE_COMMENT')).toContain('commentCreate(');
    // Each in its mutation and in the check of its answer
    expect(gql('LABEL_PART')).toMatch(/^mutation\(/);
    expect(gql('LABEL_PART')).toContain('addedLabelIds: [$label]');
    expect(code.match(/issueUpdate\b/g)).toHaveLength(27);
    expect(code.match(/commentCreate\b/g)).toHaveLength(21);
  });

  it.each([
    ['MARK_MERGED', 'mark_merged'],
    ['PROMOTE_SWAP', 'promote_plans']
  ])('uses "$%s" only inside %s', (name, owner) => {
    const body = fn(owner);
    expect(body).toContain(`linear "$${name}" "$vars"`);
    expect(code.split(`"$${name}"`)).toHaveLength(2);
    expect(code.replace(body, '')).not.toContain(`$${name}`);
  });

  it.each([
    [
      'CLOSE_PARENT',
      [
        'close_parents',
        'idea_pass',
        'dismiss_pass',
        'sentry_dismiss_pass',
        'refine_pass'
      ],
      2
    ],
    ['LABEL_PART', ['label_parts', 'idea_pass', 'ready_pass', 'chat_pass'], 0]
  ] as const)('uses "$%s" only inside %j', (name, owners, extra) => {
    for (const owner of owners) {
      // refine_pass builds its variables inline, in two writes
      expect(fn(owner)).toContain(
        owner === 'refine_pass'
          ? `linear "$${name}" "$(jq`
          : `linear "$${name}" "$vars"`
      );
    }
    expect(code.split(`"$${name}"`)).toHaveLength(
      owners.length + 1 + (extra > 0 ? extra - 1 : 0)
    );
    const bare = (text: string) =>
      text
        .split('\n')
        .filter((line) => !line.trim().startsWith('#'))
        .join('\n');
    expect(
      owners.reduce((rest, owner) => rest.replace(bare(fn(owner)), ''), code)
    ).not.toContain(`$${name}`);
  });

  it('runs idea_pass, refine_pass, draft_pass and chat_pass once, after label_parts and before promote_plans', () => {
    expect(code.match(/^ {2}idea_pass$/gm)).toHaveLength(1);
    expect(code.match(/^ {2}ready_pass$/gm)).toHaveLength(1);
    expect(code.match(/^ {2}dismiss_pass$/gm)).toHaveLength(1);
    expect(code.match(/^ {2}sentry_dismiss_pass$/gm)).toHaveLength(1);
    expect(code.match(/^ {2}sentry_wake_pass$/gm)).toHaveLength(1);
    expect(code.match(/^ {2}refine_pass$/gm)).toHaveLength(1);
    expect(code.match(/^ {2}draft_pass$/gm)).toHaveLength(1);
    expect(code).toMatch(
      /err="\$\(label_parts\)" \|\| \{[^\n]*\n {2}idea_pass\n {2}ready_pass\n {2}dismiss_pass\n {2}sentry_dismiss_pass\n {2}sentry_wake_pass\n {2}refine_pass\n {2}draft_pass\n {2}chat_pass\n {2}err="\$\(promote_plans\)"/
    );
  });

  // drop_write holds comments, which `code` leaves out, so only the count is compared
  it('uses "$UNLABEL" only inside drop_write and clear_labels', () => {
    expect(fn('drop_write')).toContain('linear "$UNLABEL" "$vars"');
    expect(fn('clear_labels')).toContain('linear "$UNLABEL" "$vars"');
    expect(code.split('"$UNLABEL"')).toHaveLength(3);
  });

  it('uses "$COMMENT_UPDATE" only inside apply_tick and drop_write', () => {
    expect(fnApply('apply_tick')).toContain('linear "$COMMENT_UPDATE" "$vars"');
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

  it('uses "$CLOSE_COMMENT" only inside close_parents, clear_labels, label_parts, promote_plans, idea_pass, refine_pass, draft_pass and chat_pass', () => {
    const owners = [
      'close_parents',
      'clear_labels',
      'label_parts',
      'promote_plans'
    ];
    for (const owner of owners) {
      expect(fn(owner)).toContain('linear "$CLOSE_COMMENT" "$vars"');
    }
    owners.push(
      'idea_pass',
      'ready_pass',
      'dismiss_pass',
      'sentry_dismiss_pass',
      'refine_pass',
      'draft_pass',
      'chat_pass'
    );
    expect(fn('sentry_dismiss_pass')).toContain(
      'linear "$CLOSE_COMMENT" "$(jq'
    );
    expect(fn('chat_pass')).toContain('linear "$CLOSE_COMMENT" "$(jq');
    expect(fn('idea_pass')).toContain('linear "$CLOSE_COMMENT" "$(jq');
    expect(fn('ready_pass')).toContain('linear "$CLOSE_COMMENT" "$(jq');
    expect(fn('dismiss_pass')).toContain('linear "$CLOSE_COMMENT" "$(jq');
    expect(fn('refine_pass')).toContain('linear "$CLOSE_COMMENT" "$(jq');
    expect(fn('draft_pass')).toContain('linear "$CLOSE_COMMENT" "$(jq');
    expect(code.split('"$CLOSE_COMMENT"')).toHaveLength(16);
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
      /if ! \$check; then\n {2}watched=true\n {2}err="\$\(watch_prs\)"[^\n]*\n {2}implement_drift\n {2}apply_lists\n {2}docs_sync\n {2}err="\$\(watch_renovate\)"[^\n]*\n {2}err="\$\(close_parents\)"[^\n]*\n {2}err="\$\(clear_labels "\$watched"\)" \|\| \{[^\n]*\n {2}err="\$\(label_parts\)" \|\| \{[^\n]*\n {2}idea_pass\n {2}ready_pass\n {2}dismiss_pass\n {2}sentry_dismiss_pass\n {2}sentry_wake_pass\n {2}refine_pass\n {2}draft_pass\n {2}chat_pass\n {2}err="\$\(promote_plans\)" \|\| \{/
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

  it('stores mergedMarked only after the merged write succeeded', () => {
    expect(code.match(/\.entry\.mergedMarked = true/g)).toHaveLength(1);
    expect(code).toMatch(
      /mark_merged "\$node" [^\n]*"\$review" \\\n[^\n]*&&\n\s*out="\$\(jq -c '\.entry\.mergedMarked = true [^\n]*\.entry\.relabelled = true[^\n]*<<<"\$out"\)"/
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
      '/suggest-improvement want=$want reel=$reel memory=${MEMORY_DIR:-none} runs=$RUNS'
    );
    expect(code).not.toContain('__list_documents');
    expect(code).not.toContain('__get_document');
  });
});

describe('run.sh Linear tools', () => {
  const code = `${SCRIPT}\n${TRIAGE}\n${DAILY}`
    .split('\n')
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

  // The plan and idle runs can hold the run for minutes, so the fresh view goes out before them
  it('publishes the queue state right after attended, before the plan query', () => {
    const early =
      '\nattended\n' +
      '# Publish the fresh queue view now: the plan and idle runs below can hold the run for minutes\n' +
      'if [[ -n "$queue_view" ]]; then\n' +
      '  [[ "$last_outcome" == idle ]] && last_outcome=running\n' +
      '  keep_state\n' +
      // In the foreground, so the exit's publish can't land before it
      '  record_queue_state sync\n' +
      'fi\n';
    expect(SCRIPT).toContain(early);
    expect(SCRIPT.indexOf(early)).toBeLessThan(
      SCRIPT.indexOf("read -r -d '' QUERY <<'GQL'")
    );
    // An idle run's exit publishes idle, not the early running
    expect(exit).toContain(
      '  [[ "$last_outcome" == running ]] && last_outcome=idle\n  record_queue_state\n'
    );
  });

  it('sends the queue state on exit, detached, never on --check', () => {
    expect(exit).toContain('  record_queue_state\n');
    expect(SCRIPT).toMatch(
      /^record_queue_state\(\) \{\n {2}\$check && return 0\n {2}telemetry_on \|\| return 0/m
    );
    expect(SCRIPT).toContain(
      'local -a row=("$last" "$attended" "$suggested" "$jl" "$view" "$watch" "$renovate" "$devlog" "$review" "$deploy" "$notify" "$devlog_next" "$suggest_next")'
    );
    expect(SCRIPT).toContain(
      '  if [[ "${1:-}" == sync ]]; then\n    telemetry_queue_state "${row[@]}"\n  else\n    ( telemetry_queue_state "${row[@]}" ) &!\n  fi\n'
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
        'suggest_next() { print \'{"state":"due"}\'; }',
        `telemetry_queue_state() { print -r -- "$#|\${11}|\${12}|\${13}" > "${home}/state"; print -r -- "\${10}" > "${home}/deploy"; }`,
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
      expect(record(dial)).toBe(`13|${dial}|{"state":"off"}|{"state":"due"}`);
    });

    it('passes the devlog gate answer as the 12th argument', () => {
      expect(record(null)?.split('|')[2]).toBe('{"state":"off"}');
    });

    it('passes the suggest gate answer as the 13th argument', () => {
      expect(record(null)?.split('|')[3]).toBe('{"state":"due"}');
    });

    it('passes an empty 11th argument without an executable notify.sh', () => {
      expect(record(null)).toBe('13||{"state":"off"}|{"state":"due"}');
    });

    describe('the deploy argument', () => {
      const deploy = () => {
        record(null);
        return readFileSync(join(home, 'deploy'), 'utf8').trim();
      };
      const desk = { tag: 'abc', phase: 'ok' };
      const nuc = {
        sha: 'a'.repeat(40),
        main: 'b'.repeat(40),
        at: '2026-12-30T10:00:00Z',
        phase: 'failed',
        changed: ['x'],
        reason: 'boom'
      };

      it('passes deploy.json as it is without nuc-apply.json', () => {
        writeFileSync(join(home, 'deploy.json'), JSON.stringify(desk));
        expect(JSON.parse(deploy())).toEqual(desk);
      });

      it('folds nuc-apply.json in as nuc, without its changed list', () => {
        writeFileSync(join(home, 'deploy.json'), JSON.stringify(desk));
        writeFileSync(join(home, 'nuc-apply.json'), JSON.stringify(nuc));
        const { changed: _, ...rest } = nuc;
        expect(JSON.parse(deploy())).toEqual({ ...desk, nuc: rest });
      });

      it('carries nuc alone without deploy.json', () => {
        writeFileSync(join(home, 'nuc-apply.json'), JSON.stringify(nuc));
        expect(JSON.parse(deploy())).toHaveProperty('nuc.phase', 'failed');
      });

      it('keeps deploy.json when nuc-apply.json is unreadable', () => {
        writeFileSync(join(home, 'deploy.json'), JSON.stringify(desk));
        writeFileSync(join(home, 'nuc-apply.json'), 'not json');
        expect(JSON.parse(deploy())).toEqual(desk);
      });

      it('passes nothing without either file', () => {
        expect(deploy()).toBe('');
      });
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

  it('has no daily spend ledger or cap left', () => {
    expect(SCRIPT).not.toContain('spent_today');
    expect(SCRIPT).not.toContain('implement_cap');
    expect(SCRIPT).not.toContain('implement-spend.jsonl');
  });

  it('records the outcome apart from its ticket and detail', () => {
    expect(SCRIPT).toContain(
      'outcome_name="$1" outcome_ticket="${2:-}" outcome_detail="${3:-}"'
    );
    expect(DAILY).toContain('run_kind=suggest');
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
    // --check only reads the lock; a normal run takes it
    expect(SCRIPT).toContain(
      "if ! $paused; then\n  # --check only reads the lock: taking it would hold back the scheduler's own run\n  if $check; then\n    run_lock_live &&"
    );
    expect(SCRIPT).toContain('    if ! take_run_lock $$; then say "busy');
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
          `LOGS="${dir}"; SCRATCH="${dir}"`,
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
        `REPO="${repo}"; LOGS="${logs}"; SCRATCH="${logs}"; check=false`,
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
      `LOGS="${root}"; SCRATCH="${root}"; REPO="${root}/work"`,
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

describe('run.sh implement_drift', () => {
  const cut = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  const fns = [cut('implement_live'), cut('implement_drift')];
  requireTools('zsh');
  let root: string;

  const lockDir = () => join(root, 'implement.lock');
  const minutesAgo = (minutes: number) =>
    new Date(Date.now() - minutes * 60 * 1000);
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  const stamp = (name: string) => join(lockDir(), name);

  // A session that started `started` minutes ago, holding the lock with this process's pid; its key
  // was taken `taken` minutes ago (when it started, unless a loop took the key later)
  const session = (opts: {
    key?: string;
    started?: number;
    taken?: number;
    entry?: Record<string, unknown> | null;
    files?: Record<string, string>;
  }) => {
    mkdirSync(lockDir());
    writeFileSync(stamp('pid'), `${process.pid}\n`);
    utimesSync(
      stamp('pid'),
      minutesAgo(opts.started ?? 60),
      minutesAgo(opts.started ?? 60)
    );
    writeFileSync(stamp('key'), `${opts.key ?? 'COD-7 plan approved'}\n`);
    utimesSync(
      stamp('key'),
      minutesAgo(opts.taken ?? opts.started ?? 60),
      minutesAgo(opts.taken ?? opts.started ?? 60)
    );
    for (const [name, text] of Object.entries(opts.files ?? {}))
      writeFileSync(stamp(name), text);
    if (opts.entry !== null)
      writeFileSync(
        join(root, 'watch.json'),
        JSON.stringify({
          'COD-7': { pr: 12, state: 'merged', ...opts.entry }
        })
      );
  };
  // kill -0 stays real for implement_live; the TERM is only recorded. ps names the owner's command. gh prints the given PR answer
  // (or fails without one) and gh_read runs it as is.
  const drift = (
    grace?: string,
    pr?: Record<string, unknown> | null,
    open: Record<string, unknown>[] | null = [],
    psCommand = 'zsh /home/agent/.cdwr/agent-queue/implement.sh COD-7 plan approved',
    extraEnv: Record<string, string> = {}
  ) =>
    spawnSync(
      'zsh',
      [
        '-c',
        [
          `HOME_DIR="${root}"`,
          grace ? `AGENT_QUEUE_DRIFT_GRACE="${grace}"` : '',
          'note() { print -r -- "$*" >> "$HOME_DIR/notes"; }',
          'record() { print -r -- "$*" >> "$HOME_DIR/records"; }',
          'kill() { if [[ "$1" == -0 ]]; then builtin kill "$@"; else print -r -- "$*" >> "$HOME_DIR/kills"; fi; }',
          'gh_read() { "$@"; }',
          'ps() { [[ "$2" == 2147483647 ]] && return 1; print -r -- "$PS_COMMAND"; }',
          pr
            ? 'gh() { print -r -- "$*" >> "$HOME_DIR/gh"; if [[ "$2" == list ]]; then [[ -n "$GH_LIST" ]] && print -r -- "$GH_LIST"; else print -r -- "$GH_ANSWER"; fi; }'
            : 'gh() { return 1; }',
          ...fns,
          'implement_drift'
        ].join('\n')
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          GH_ANSWER: JSON.stringify(pr ?? {}),
          GH_LIST: open ? JSON.stringify(open) : '',
          PS_COMMAND: psCommand,
          ...extraEnv
        }
      }
    ).status;
  const merged = (minutes: number) => ({
    state: 'MERGED',
    headRefName: 'cod-7-fix',
    mergedAt: minutesAgo(minutes).toISOString(),
    closedAt: minutesAgo(minutes).toISOString()
  });
  const closed = (minutes: number) => ({
    state: 'CLOSED',
    headRefName: 'cod-7-fix',
    mergedAt: null,
    closedAt: minutesAgo(minutes).toISOString()
  });
  const reopened = {
    state: 'OPEN',
    headRefName: 'cod-7-fix',
    mergedAt: null,
    closedAt: null
  };
  const stopFile = (minutes: number) => {
    writeFileSync(stamp('stop'), 'PR 12 merged 30 min ago\n');
    utimesSync(stamp('stop'), minutesAgo(minutes), minutesAgo(minutes));
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'impl-drift-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('is found in run.sh', () => {
    for (const f of fns) expect(f).not.toBe('');
  });

  it('stops a session whose PR merged 20 minutes ago, after it started', () => {
    session({ entry: {} });
    expect(drift(undefined, merged(20))).toBe(0);
    expect(read('implement.lock/stop')).toBe('PR 12 merged 20 min ago\n');
    expect(read('kills')).toBe(`-TERM ${process.pid}\n`);
    expect(read('notes')).toContain(
      'drift: stopped the implement session on COD-7: PR 12 merged 20 min ago'
    );
    expect(read('gh')).toContain('pr view 12 --repo codeware-sthlm/cdwr');
    expect(read('records')).toBe('');
  });

  it('takes the PR number from implement.lock/pr when the watch lacks the ticket', () => {
    session({ entry: null, files: { pr: '12\n' } });
    drift(undefined, merged(20));
    expect(read('implement.lock/stop')).toBe('PR 12 merged 20 min ago\n');
    expect(read('kills')).toBe(`-TERM ${process.pid}\n`);
  });

  it('caches the watch PR number in implement.lock/pr, overwriting a changed one', () => {
    session({ entry: {}, files: { pr: '9\n' } });
    drift(undefined, reopened);
    expect(read('implement.lock/pr')).toBe('12\n');
  });

  it('stops a PR closed 20 minutes ago by its closedAt', () => {
    session({ entry: {} });
    drift(undefined, closed(20));
    expect(read('implement.lock/stop')).toBe('PR 12 closed 20 min ago\n');
    expect(read('kills')).toBe(`-TERM ${process.pid}\n`);
  });

  it('makes no gh call while the watch says the PR is open, but caches its number', () => {
    session({ entry: { state: 'open' } });
    drift(undefined, merged(20));
    expect(read('gh')).toBe('');
    expect(read('implement.lock/pr')).toBe('12\n');
    expect(existsSync(stamp('stop'))).toBe(false);
  });

  it('leaves a PR on another ticket branch alone', () => {
    session({ entry: {} });
    drift(undefined, { ...merged(20), headRefName: 'cod-12-x' });
    expect(existsSync(stamp('stop'))).toBe(false);
    expect(read('kills')).toBe('');
  });

  it('leaves a closed PR alone while an open replacement is on the ticket branch prefix', () => {
    session({ entry: {} });
    drift(undefined, closed(20), [
      { number: 13, headRefName: 'cod-7-second-try' }
    ]);
    expect(read('gh')).toContain('pr list --repo codeware-sthlm/cdwr');
    expect(existsSync(stamp('stop'))).toBe(false);
    expect(read('kills')).toBe('');
  });

  it('stops a closed PR when the open PRs are other tickets', () => {
    session({ entry: {} });
    drift(undefined, closed(20), [{ number: 13, headRefName: 'cod-70-x' }]);
    expect(read('implement.lock/stop')).toBe('PR 12 closed 20 min ago\n');
  });

  it('leaves a closed PR alone when the open PRs fill a whole page', () => {
    session({ entry: {} });
    const page = Array.from({ length: 1000 }, (_, i) => ({
      number: 100 + i,
      headRefName: 'cod-70-x'
    }));
    drift(undefined, closed(20), page);
    expect(existsSync(stamp('stop'))).toBe(false);
    expect(read('kills')).toBe('');
  });

  it('leaves a lock alone whose pid is no longer implement.sh', () => {
    session({ entry: {} });
    drift(undefined, merged(20), [], 'node vitest');
    expect(existsSync(stamp('stop'))).toBe(false);
    expect(read('kills')).toBe('');
  });

  it('leaves a closed PR alone when the open PRs cannot be read', () => {
    session({ entry: {} });
    drift(undefined, closed(20), null);
    expect(existsSync(stamp('stop'))).toBe(false);
  });

  it('does not list open PRs for a merge', () => {
    session({ entry: {} });
    drift(undefined, merged(20));
    expect(read('gh')).not.toContain('pr list');
  });

  it('leaves a reopened PR alone', () => {
    session({ entry: {} });
    drift(undefined, reopened);
    expect(existsSync(stamp('stop'))).toBe(false);
    expect(read('kills')).toBe('');
  });

  it('leaves a merge inside the grace alone', () => {
    session({ entry: {} });
    drift(undefined, merged(5));
    expect(existsSync(stamp('stop'))).toBe(false);
    expect(read('kills')).toBe('');
  });

  it('leaves a PR that ended before the session started alone', () => {
    session({ entry: {}, started: 10 });
    drift(undefined, merged(30));
    expect(existsSync(stamp('stop'))).toBe(false);
    expect(read('kills')).toBe('');
  });

  it('counts from when the ticket in hand was taken, not from the launch', () => {
    // The PR ended 30 minutes ago: after the launch, before this key was taken
    session({ entry: {}, started: 60, taken: 10 });
    drift(undefined, merged(30));
    expect(existsSync(stamp('stop'))).toBe(false);
    expect(read('kills')).toBe('');
  });

  it('stops a PR that ended after the current key was taken', () => {
    session({ entry: {}, started: 60, taken: 40 });
    drift(undefined, merged(30));
    expect(read('implement.lock/stop')).toBe('PR 12 merged 30 min ago\n');
    expect(read('kills')).toBe(`-TERM ${process.pid}\n`);
  });

  describe('a loop waiting in wait.sh', () => {
    // A fake /proc: one dir per pid, its cmdline NUL separated as the kernel gives it
    const proc = (pid: string, cmdline?: string) => {
      mkdirSync(join(root, 'proc', pid), { recursive: true });
      if (cmdline !== undefined)
        writeFileSync(join(root, 'proc', pid, 'cmdline'), cmdline);
    };
    const asProc = () => ({ AGENT_QUEUE_PROC: join(root, 'proc') });
    const stops = (waiting: string) => {
      session({ entry: {}, files: { waiting } });
      drift(undefined, merged(20), [], undefined, asProc());
      return existsSync(stamp('stop'));
    };

    it('is left alone, its PR ending being no work cut short', () => {
      proc('4242', 'zsh\0/opt/agent-queue/wait.sh\0--loop\0');
      expect(stops('4242\n')).toBe(false);
      expect(read('kills')).toBe('');
      expect(read('gh')).toBe('');
    });

    it('is stopped when the waiting pid is not wait.sh', () => {
      proc('4242', 'node\0vitest\0');
      expect(stops('4242\n')).toBe(true);
    });

    it('is stopped when the waiting pid is gone', () => {
      mkdirSync(join(root, 'proc'));
      expect(stops('4242\n')).toBe(true);
    });

    it('is stopped when the marker is not a pid', () => {
      proc('4242', 'zsh\0/opt/agent-queue/wait.sh\0');
      expect(stops('soon\n')).toBe(true);
    });
  });

  it('leaves the session alone when GitHub cannot be read', () => {
    session({ entry: {} });
    expect(drift(undefined, null)).toBe(0);
    expect(existsSync(stamp('stop'))).toBe(false);
    expect(read('kills')).toBe('');
  });

  it('sends no second TERM to a stop under 5 minutes old', () => {
    session({ entry: {} });
    stopFile(4);
    drift(undefined, merged(20));
    expect(read('kills')).toBe('');
    expect(existsSync(stamp('stop-warned'))).toBe(false);
  });

  it('sends TERM again to an old stop, warns once after 15 minutes and never kills', () => {
    session({ entry: {} });
    stopFile(6);
    drift(undefined, merged(20));
    expect(read('kills')).toBe(`-TERM ${process.pid}\n`);
    expect(existsSync(stamp('stop-warned'))).toBe(false);
    stopFile(16);
    drift(undefined, merged(20));
    drift(undefined, merged(20));
    expect(read('kills')).toBe(`-TERM ${process.pid}\n`.repeat(3));
    expect(read('kills')).not.toContain('KILL');
    expect(existsSync(stamp('stop-warned'))).toBe(true);
    expect(read('records').split('\n').filter(Boolean)).toEqual([
      'warn COD-7 drift: the stop on COD-7 has not taken after 15 min'
    ]);
    expect(read('notes').match(/has not taken after 15 min/g)).toHaveLength(1);
  });

  it('leaves a key without a COD ticket alone', () => {
    session({ key: 'PR 754', entry: {} });
    drift(undefined, merged(20));
    expect(existsSync(stamp('stop'))).toBe(false);
    expect(read('kills')).toBe('');
  });

  it('leaves a ticket the watch does not hold alone', () => {
    session({ entry: null });
    drift(undefined, merged(20));
    expect(existsSync(stamp('stop'))).toBe(false);
    expect(read('kills')).toBe('');
  });

  it('does nothing without a live lock', () => {
    session({ entry: {} });
    writeFileSync(stamp('pid'), '2147483647\n');
    drift(undefined, merged(20));
    expect(existsSync(stamp('stop'))).toBe(false);
    expect(read('kills')).toBe('');
  });

  it('does nothing without a lock', () => {
    writeFileSync(
      join(root, 'watch.json'),
      JSON.stringify({ 'COD-7': { pr: 12 } })
    );
    expect(drift(undefined, merged(20))).toBe(0);
    expect(read('kills')).toBe('');
  });

  it('honours AGENT_QUEUE_DRIFT_GRACE', () => {
    session({ entry: {} });
    drift('30', merged(20));
    expect(read('kills')).toBe('');
    drift('10', merged(20));
    expect(read('kills')).toBe(`-TERM ${process.pid}\n`);
  });
});

describe('run.sh queue lock', () => {
  const cut = (name: string) =>
    `${PLATFORM}\n${SCRIPT}`.match(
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

  it('reads each comment’s parent, so a reply in the PR-ready thread is seen (watch.jq `handoff_reply`)', () => {
    const start = LIB.indexOf("read -r -d '' ATTENDED_QUERY");
    const fragment = LIB.slice(
      LIB.indexOf('fragment queued', start),
      LIB.indexOf('\nGQL\n', start)
    );
    expect(fragment).toContain(
      'comments(first: 50, orderBy: createdAt) { nodes { id body createdAt user { id app } parent { id } } }'
    );
  });

  it.each([
    ['QUERY', 'page_check plan ', SCRIPT],
    ['IDEAS', 'page_check suggest ', DAILY],
    ['PLANNED', 'page_check planned ', SCRIPT],
    ['PARENTS', 'page_check close ', SCRIPT],
    ['PARTS', 'page_check label ', SCRIPT]
  ])('%s asks for its page and its answer is checked', (name, call, text) => {
    const start = text.indexOf(`read -r -d '' ${name} <<'GQL'`);
    const query = text.slice(start, text.indexOf('\nGQL\n', start));
    expect(query).toContain('pageInfo { hasNextPage }');
    // The variable the answer is read into, then the check of that variable after the read
    const read = text.match(new RegExp(`(\\w+)="\\$\\(linear "\\$${name}"`));
    expect(read).not.toBeNull();
    const at = text.indexOf(read?.[0] ?? '');
    const line = text.slice(text.indexOf(call, at)).split('\n')[0];
    expect(text.indexOf(call, at)).toBeGreaterThan(at);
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

describe('run.sh mark_merged', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  const source = SCRIPT.slice(
    SCRIPT.indexOf("read -r -d '' MARK_MERGED <<"),
    SCRIPT.indexOf('\n}\n', SCRIPT.indexOf('mark_merged() {')) + 3
  );
  requireTools('zsh', 'jq');
  let root: string;

  const node = {
    id: 'uuid-9',
    identifier: 'COD-9',
    description: 'Do the thing.',
    labels: {
      nodes: [
        { id: 'l-working', name: 'agent:working' },
        { id: 'l-bug', name: 'bug' }
      ]
    }
  };
  const WHEN = '2026-12-01T10:30:00Z';

  // Runs mark_merged with a fake Linear answering `answer`; the variables of each call go to `calls`
  const run = (
    args: { relabel: boolean; review: string; done: string; close: boolean },
    answer: unknown = { data: { issueUpdate: { success: true } } }
  ) => {
    writeFileSync(join(root, 'answer.json'), JSON.stringify(answer));
    const script = [
      `ROOT="${root}"; HOME_DIR="${root}"; check=false`,
      `note() { print -r -- "$*" >> "$ROOT/notes"; }`,
      `record() { print -r -- "$*" >> "$ROOT/records"; }`,
      `watch() { jq -L "${DIR}" "$@"; }`,
      'watch_err() { :; }',
      'linear() { print -r -- "$2" >> "$ROOT/calls"; cat "$ROOT/answer.json"; }',
      source,
      `mark_merged '${JSON.stringify(node)}' ${WHEN} '${args.review}' ${args.relabel} '${args.done}' ${args.close}; print -r -- "rc=$?"`
    ].join('\n');
    return spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
  };
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  const calls = () =>
    read('calls')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'mark-merged-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('sets the ticket Done and the Next line in one write, no labels', () => {
    const result = run({
      relabel: false,
      review: 'l-review',
      done: 'done-id',
      close: true
    });
    expect(result.stdout).toContain('rc=0');
    const sent = calls();
    expect(sent).toHaveLength(1);
    expect(sent[0].id).toBe('uuid-9');
    expect(sent[0].input.stateId).toBe('done-id');
    expect(sent[0].input.description).toContain(
      '**Next:** merged 2026-12-01 10:30Z'
    );
    expect(sent[0].input).not.toHaveProperty('addedLabelIds');
    expect(sent[0].input).not.toHaveProperty('removedLabelIds');
    expect(read('records')).toBe('merged-done COD-9 PR merged, set Done\n');
    expect(read('notes')).toContain('watch: COD-9 merged, set Done');
  });

  it('adds agent:review and removes the other agent labels when relabelling', () => {
    const result = run({
      relabel: true,
      review: 'l-review',
      done: 'done-id',
      close: false
    });
    expect(result.stdout).toContain('rc=0');
    const [sent] = calls();
    expect(sent.input.addedLabelIds).toEqual(['l-review']);
    expect(sent.input.removedLabelIds).toEqual(['l-working']);
    expect(sent.input).not.toHaveProperty('stateId');
    expect(read('records')).toBe('merged-next COD-9 merged Next line set\n');
    expect(read('notes')).toContain(
      'watch: COD-9 merged outside review, relabelled agent:review'
    );
  });

  it('writes only the Next line when there is nothing else to do', () => {
    const result = run({ relabel: false, review: '', done: '', close: false });
    expect(result.stdout).toContain('rc=0');
    const [sent] = calls();
    expect(Object.keys(sent.input)).toEqual(['description']);
    expect(read('notes')).toContain('watch: COD-9 merged, Next line set');
  });

  it('warns and fails when Linear does not take the write', () => {
    const result = run(
      { relabel: false, review: 'l-review', done: 'done-id', close: true },
      { data: { issueUpdate: { success: false } } }
    );
    expect(result.stdout).toContain('rc=1');
    expect(read('records')).toBe('warn COD-9 watch: merged write failed\n');
  });

  it('warns without a Done state and still writes the Next line', () => {
    const result = run({
      relabel: false,
      review: 'l-review',
      done: '',
      close: true
    });
    expect(result.stdout).toContain('rc=0');
    const [sent] = calls();
    expect(Object.keys(sent.input)).toEqual(['description']);
    expect(read('records')).toContain('watch: no Done state for COD-9');
    expect(read('records')).toContain('merged-next COD-9');
  });

  it('refuses to relabel without an agent:review label, and sends nothing', () => {
    const result = run({
      relabel: true,
      review: '',
      done: 'done-id',
      close: false
    });
    expect(result.stdout).toContain('rc=1');
    expect(read('calls')).toBe('');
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
      'mark_merged() { print -r -- "$*" >> "$ROOT/relabels"; }',
      // The drops have their own spec
      'drop_pass() { :; }',
      'rerun_answer_pass() { :; }',
      // The area events: one JSON line per call
      'area_event() { print -r -- "$1" >> "$ROOT/area-events"; [[ ! -f "$ROOT/area-fail" ]]; }',
      'area_remember() { print -r -- "$*" >> "$ROOT/area-remembered"; }',
      // The drift note has its own spec; here it records the drift it was given
      'ruleset_drift_note() { print -r -- "$1" >> "$ROOT/drift"; }',
      // The request: one line per call; it fails with a reason while copilot-fail exists
      'copilot_request() { print -r -- "$1" >> "$ROOT/copilot"; [[ -f "$ROOT/copilot-fail" ]] || return 0; print -r -- "no Copilot seat"; return 1; }',
      `linear() { [[ "$1" == l ]] && { print -r -- '{"data":{"issueLabels":{"nodes":[{"id":"rev","team":null}]},"teams":{"nodes":[{"states":{"nodes":[{"id":"done-id","name":"Done","type":"completed","position":1}]}}]}}}'; return 0; }; cat "$ROOT/page-$(jq -r '.after // "1"' <<<"$2").json"; }`,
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

    it('marks a merged PR’s open ticket Done once, and stores mergedMarked', () => {
      const open = { ...readyTicket, state: { type: 'started' } };
      // Ten minutes ago: the write waits 5 minutes and stops after a day
      const mergedAt = new Date(Date.now() - 10 * 60_000)
        .toISOString()
        .replace(/\.\d+Z$/, 'Z');
      run('feature/cod-5', [[open]], false, {
        pr: { ...greenPr(), state: 'MERGED', mergedAt }
      });
      const call = read('relabels').split('\n')[0];
      expect(call).toContain('COD-5');
      expect(call).toContain(`${mergedAt} rev false done-id true`);
      expect(entry().mergedMarked).toBe(true);
    });

    it('marks it with the stored merge time when GitHub leaves mergedAt out', () => {
      const open = { ...readyTicket, state: { type: 'started' } };
      const mergedAt = new Date(Date.now() - 10 * 60_000)
        .toISOString()
        .replace(/\.\d+Z$/, 'Z');
      writeFileSync(
        join(root, 'watch.json'),
        JSON.stringify({ 'COD-5': { pr: 754, state: 'merged', mergedAt } })
      );
      run('feature/cod-5', [[open]], false, {
        pr: { ...greenPr(), state: 'MERGED', mergedAt: null }
      });
      expect(read('relabels').split('\n')[0]).toContain(
        `${mergedAt} rev false done-id true`
      );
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
      `ROOT="${root}"; HOME_DIR="${root}"; LOGS="${root}"; SCRATCH="${root}"`,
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

  // Runs the file loop with this machine called `agent`; prints the kept items.
  // `live` and `lockSince` stand in for implement.lock, `check` for the --check run
  const sweep = (
    opts: { check?: boolean; live?: boolean; lockSince?: number } = {}
  ) => {
    const script = [
      'set -uo pipefail',
      'host_id() { print agent; }',
      `implement_live() { ${opts.live ? 'true' : 'false'}; }`,
      `live_lock=${opts.live ? 'true' : 'false'}`,
      `lock_since=${opts.lockSince ?? 0}`,
      `check=${opts.check ? 'true' : 'false'}`,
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

  describe('local implement files (COD-1053)', () => {
    const local = (
      id: string,
      extra: Record<string, unknown> = {},
      host = 'agent'
    ) =>
      writeFileSync(
        join(root, `${id}.json`),
        JSON.stringify({
          host,
          pid: 999999,
          kind: 'implement',
          state: 'working',
          startedAt: '2026-12-13T10:00:00Z',
          lastSeen: new Date().toISOString(),
          ...extra
        })
      );
    const file = (id: string) =>
      JSON.parse(readFileSync(join(root, `${id}.json`), 'utf8'));

    it('ends a working file when no run holds the lock', () => {
      local('impl');
      sweep();
      expect(file('impl')).toMatchObject({
        state: 'ended',
        detail: 'process gone'
      });
    });

    it('writes nothing on --check', () => {
      local('impl');
      sweep({ check: true });
      expect(file('impl').state).toBe('working');
    });

    it('leaves a file alone while a live lock has an unknown time', () => {
      local('impl');
      sweep({ live: true, lockSince: 0 });
      expect(file('impl').state).toBe('working');
    });

    it('leaves a file started after the live lock was taken', () => {
      local('impl', { startedAt: '2026-12-13T10:00:00Z' });
      const lockSince = Date.parse('2026-12-13T09:00:00Z') / 1000;
      sweep({ live: true, lockSince });
      expect(file('impl').state).toBe('working');
    });

    it('ends a file started before the live lock was taken', () => {
      local('impl', { startedAt: '2026-12-13T08:00:00Z' });
      const lockSince = Date.parse('2026-12-13T09:00:00Z') / 1000;
      sweep({ live: true, lockSince });
      expect(file('impl').state).toBe('ended');
    });

    it('leaves an attended file with a dead pid', () => {
      local('att', { kind: 'attended' });
      sweep();
      expect(file('att').state).toBe('working');
    });

    it('leaves a mirrored file from another host', () => {
      local('mirror', {}, 'mac');
      sweep();
      expect(file('mirror').state).toBe('working');
    });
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
    'deploy-watch.sh',
    'triage.sh',
    'apply.sh',
    'daily.sh',
    'desk.sh',
    'platform.sh',
    'watch.jq',
    'guard.jq',
    'implement.sh',
    'chat.sh',
    'chat.jq',
    'github-app.sh',
    'notify.sh',
    'checkin.sh',
    'telemetry.sh',
    'plan-usage.sh',
    'plan-limits.jq',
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

  describe('queue_job_line', () => {
    const line = (opts: { job?: string; paused?: boolean }) =>
      zsh(
        [
          `job='${opts.job ?? 'Job: every 10 min · image sha-0123456'}'`,
          `paused=${opts.paused ?? false}`,
          fn('queue_job_line'),
          'queue_job_line'
        ].join('\n')
      );

    it('leaves the job line bare', () => {
      expect(line({})).toBe('Job: every 10 min · image sha-0123456');
    });

    it('appends the pause last', () => {
      expect(line({ paused: true })).toBe(
        'Job: every 10 min · image sha-0123456 · paused'
      );
    });

    it('prints nothing for an empty job line', () => {
      expect(line({ job: '', paused: true })).toBe('');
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
    const failures = SOURCES.split('\n')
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
        `HOME_DIR="${dir}" LOGS="${dir}" SCRATCH="${dir}" WATCH_DIR="${dir}"`,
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

describe('run.sh parked_notices', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  const AQ_DIR = fileURLToPath(
    new URL('../../../agent-queue', import.meta.url)
  );
  const APP = 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841';
  const PERSON = 'c467d1e2-0000-4000-8000-000000000001';
  requireTools('zsh', 'jq');
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'parked-notices-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const comment = (id: string, body: string, at: string, user = APP) => ({
    id,
    body,
    createdAt: at,
    user: { id: user, app: user === APP }
  });
  const ticket = (
    id: string,
    comments: unknown[],
    label = 'agent:needs-input'
  ) => ({
    identifier: id,
    state: { type: 'started' },
    labels: { nodes: [{ name: label }] },
    comments: { nodes: comments }
  });
  const ASK = (id: string, line = 'Which table holds it?') =>
    comment(
      id,
      `**Agent needs input**\n\n${line}\n\nMore detail.`,
      '2026-12-01T10:00:00Z'
    );

  // Runs the function over the nodes, with a notice that records its level, text and push kind
  const run = (nodes: unknown[], seen?: unknown) => {
    if (seen !== undefined)
      writeFileSync(join(home, 'pushed-parked.json'), JSON.stringify(seen));
    const script = [
      'set -uo pipefail',
      `HOME_DIR="${home}"`,
      `watch() { jq -L "${AQ_DIR}" "$@"; }`,
      // A text holding FAIL stands for a notice that failed to spool, under strict only
      `notice() { print -r -- "$1|$3|$4" >> "${home}/notices"; [[ "$5" != strict || "$3" != *FAIL* ]]; }`,
      fn('parked_notices'),
      `parked_notices '${JSON.stringify({ data: { issues: { nodes } } })}'`
    ].join('\n');
    const res = spawnSync('zsh', ['-c', script], { encoding: 'utf8' });
    expect(res.status).toBe(0);
    const read = (f: string) =>
      existsSync(join(home, f)) ? readFileSync(join(home, f), 'utf8') : null;
    return {
      notices: (read('notices') ?? '').split('\n').filter(Boolean),
      pushed: JSON.parse(read('pushed-parked.json') ?? 'null') as
        string[] | null
    };
  };

  it('records the current gates on the first run and sends nothing', () => {
    const r = run([ticket('COD-1', [ASK('c-1')])]);
    expect(r.notices).toEqual([]);
    expect(r.pushed).toEqual(['c-1']);
  });

  it('sends one parked notice for a gate it has not seen, naming its first line', () => {
    const r = run(
      [
        ticket('COD-1', [ASK('c-1')]),
        ticket('COD-2', [ASK('c-2', 'Merge or split?')])
      ],
      ['c-1']
    );
    expect(r.notices).toEqual([
      'action|COD-2 waits on you: Merge or split?|parked'
    ]);
    expect(r.pushed).toEqual(['c-1', 'c-2']);
  });

  it('sends a ready plan as a gate too, and a second gate on the same ticket as a new key', () => {
    const plan = comment(
      'c-9',
      '**Agent: plan ready**\n\nApprove to implement.',
      '2026-12-02T10:00:00Z'
    );
    const r = run([ticket('COD-1', [ASK('c-1'), plan])], ['c-1']);
    expect(r.notices).toEqual([
      'action|COD-1 waits on you: Approve to implement.|parked'
    ]);
  });

  it('keeps a gate whose notice failed to spool unseen, to try again', () => {
    const r = run(
      [
        ticket('COD-1', [ASK('c-1', 'FAIL to spool')]),
        ticket('COD-2', [ASK('c-2')])
      ],
      []
    );
    expect(r.notices).toHaveLength(2);
    expect(r.pushed).toEqual(['c-2']);
  });

  it('prunes keys no longer listed and tells nothing twice', () => {
    const again = run([ticket('COD-1', [ASK('c-1')])], ['c-1', 'c-gone']);
    expect(again.notices).toEqual([]);
    expect(again.pushed).toEqual(['c-1']);
  });

  it('skips an answered gate, another label and a closed ticket', () => {
    const answered = ticket('COD-1', [
      ASK('c-1'),
      comment('c-2', 'Use the first.', '2026-12-01T11:00:00Z', PERSON)
    ]);
    const review = ticket('COD-2', [ASK('c-3')], 'agent:review');
    const done = {
      ...ticket('COD-3', [ASK('c-4')]),
      state: { type: 'completed' }
    };
    const r = run([answered, review, done], []);
    expect(r.notices).toEqual([]);
    expect(r.pushed).toEqual([]);
  });

  it('is wired after the audit notices, which a --check run never reaches', () => {
    expect(SCRIPT).toContain('parked_notices "$resp"');
    expect(SCRIPT.indexOf('parked_notices "$resp"')).toBeGreaterThan(
      SCRIPT.indexOf('audit_notices "$queue_view"')
    );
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
      'audit($now; $watch; $launch; $runnable; $wide[0]; $session)'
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

  describe('push kinds of the scheduler and daily notices', () => {
    it('marks a failed launch and a budget cap run_failed', () => {
      expect(SCRIPT).toMatch(
        /notice urgent scheduler "Agent queue: \$label hit the [^\n]*Log: \$log" run_failed\n/
      );
      expect(SCRIPT).toMatch(
        /notice urgent scheduler "Agent queue: \$label failed \(exit \$rc\)\. Log: \$log" run_failed\n/
      );
    });

    it('marks the reel and devlog draft notices waiting', () => {
      expect(DAILY).toMatch(
        /notice action suggest "Agent reel: [^\n]*" waiting\n/
      );
      expect(DAILY).toMatch(
        /notice action devlog "Devlog draft: [^\n]*" waiting\n/
      );
    });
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
        `notice() { print -r -- "$1|$3|$4" >> "${home}/notices"; }`,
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
        'action|Gap: COD-1 is Done but still agent:ready. Remove the label|waiting'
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
        'action|Gap: COD-1 is Done but still agent:ready. Remove the label|waiting'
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
        'action|Agent queue: 5 new gaps, e.g. COD-1 is Done but still agent:ready. See cdwr agent status or the desk.|waiting'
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
        'action|Gap: COD-2 is Done but still agent:ready. Remove the label|waiting'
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
      'audit($now; $watch; $launch; $runnable; $wide[0]; $session)'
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

// A desk Rerun answers a gate:rerun gate after the watch (DESK.md, Rerun)
describe('run.sh rerun_answer_pass', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  const AQ_DIR = fileURLToPath(
    new URL('../../../agent-queue', import.meta.url)
  );
  const APP = 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841';
  const PERSON = 'c467d1e2-0000-4000-8000-000000000001';
  requireTools('zsh', 'jq');
  let home: string;

  const gate = (
    kind: string,
    extra: unknown[] = [],
    parent: { id: string } | null = null,
    lead = ''
  ) => ({
    id: 'uuid-7',
    identifier: 'COD-7',
    state: { type: 'started' },
    labels: { nodes: [{ id: 'l-input', name: 'agent:needs-input' }] },
    comments: {
      nodes: [
        {
          id: 'c-gate',
          body: `${lead}**Agent needs input** \`gate:${kind}\`: may I rerun?\n\n1. Rerun (recommended)`,
          createdAt: '2026-12-30T10:00:00Z',
          user: { id: APP },
          parent
        },
        ...extra
      ]
    }
  });
  const queued = {
    ticket: 'COD-7',
    pr: '42',
    actor: 'hakan',
    told: 'run 11: HTTP 201, attempt 1→2'
  };

  const pass = (
    nodes: unknown[],
    opts: { fail?: boolean; lines?: number; at?: string } = {}
  ) => {
    const line = opts.at ? { ...queued, at: opts.at } : queued;
    writeFileSync(
      join(home, 'rerun-answers'),
      (JSON.stringify(line) + '\n').repeat(opts.lines ?? 1)
    );
    if (opts.fail) writeFileSync(join(home, 'fail-reply'), '');
    const script = [
      `HOME_DIR="${home}"; RERUN_ANSWERS="${home}/rerun-answers"; DROP_REPLY=REPLY`,
      `note() { print -r -- "$*" >> "${home}/notes"; }`,
      `watch() { jq -L "${AQ_DIR}" "$@"; }`,
      'linear() {',
      `  print -r -- "$2" >> "${home}/calls"`,
      `  [[ -e "${home}/fail-reply" ]] && print '{}' || print -r -- '{"data":{"commentCreate":{"success":true}}}'`,
      '}',
      fn('drop_answer'),
      fn('rerun_answer_pass'),
      `rerun_answer_pass '${JSON.stringify(nodes).replace(/'/g, "'\\''")}'`
    ].join('\n');
    const result = spawnSync('zsh', ['-c', script], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '', HOME: home }
    });
    const lines = (name: string) =>
      existsSync(join(home, name))
        ? readFileSync(join(home, name), 'utf8').trim().split('\n')
        : [];
    return {
      stderr: result.stderr,
      calls: lines('calls').map(
        (l) => JSON.parse(l) as Record<string, unknown>
      ),
      left: lines('rerun-answers'),
      notes: lines('notes')
    };
  };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'rerun-answer-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('answers a gate:rerun gate in its thread and clears the queue', () => {
    const r = pass([gate('rerun')]);
    expect(r.stderr).toBe('');
    expect(r.calls).toEqual([
      {
        id: 'uuid-7',
        parent: 'c-gate',
        body: '**Agent: reran on the desk** hakan reran the failed checks on PR 42 from the desk: run 11: HTTP 201, attempt 1→2. This answers the gate with 1.'
      }
    ]);
    expect(r.left).toEqual([]);
    expect(r.notes).toEqual(['rerun answer: COD-7 gate:rerun answered']);
  });

  it('answers a ticket once when it was rerun twice in the tick', () => {
    const r = pass([gate('rerun')], { lines: 2 });
    expect(r.calls).toHaveLength(1);
    expect(r.left).toEqual([]);
  });

  it('reads the tag of a gate whose body starts with a blank line', () => {
    expect(pass([gate('rerun', [], null, '\n')]).calls).toHaveLength(1);
  });

  it('replies in the thread of a gate that is itself a reply', () => {
    const n = gate('rerun', [], { id: 'c-top' });
    expect(pass([n]).calls[0]?.['parent']).toBe('c-top');
  });

  it.each([
    ['another gate kind', [gate('question')]],
    [
      'a gate already answered',
      [
        gate('rerun', [
          {
            id: 'c-1',
            body: '1',
            createdAt: '2026-12-30T11:00:00Z',
            user: { id: PERSON },
            parent: { id: 'c-gate' }
          }
        ])
      ]
    ],
    ['a ticket no longer watched', []],
    [
      'a ticket no longer waiting',
      [
        {
          ...gate('rerun'),
          labels: { nodes: [{ id: 'l-w', name: 'agent:working' }] }
        }
      ]
    ]
  ])('posts nothing for %s and drops the line', (_n, nodes) => {
    const r = pass(nodes);
    expect(r.calls).toEqual([]);
    expect(r.left).toEqual([]);
    expect(r.notes).toEqual([
      'rerun answer: COD-7 has no unanswered gate:rerun, nothing posted'
    ]);
  });

  it('keeps the line when Linear refuses the reply', () => {
    const r = pass([gate('rerun')], { fail: true });
    expect(r.calls).toHaveLength(1);
    expect(r.left.map((l) => JSON.parse(l))).toEqual([queued]);
  });

  it('tries a ticket rerun twice once when Linear refuses, keeping one line', () => {
    const r = pass([gate('rerun')], { fail: true, lines: 2 });
    expect(r.calls).toHaveLength(1);
    expect(r.left.map((l) => JSON.parse(l))).toEqual([queued]);
  });

  it('answers a gate posted before the rerun', () => {
    expect(
      pass([gate('rerun')], { at: '2026-12-30T10:05:00Z' }).calls
    ).toHaveLength(1);
  });

  it('posts nothing for a gate posted after the rerun', () => {
    const r = pass([gate('rerun')], { at: '2026-12-30T09:55:00Z' });
    expect(r.calls).toEqual([]);
    expect(r.left).toEqual([]);
  });
});

// Dropping an item (DROP.md): the desk's drop commands and the `drop:` replies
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
      rows?: Array<{
        id: number;
        kind?: 'drop' | 'done';
        args: Record<string, unknown>;
      }>;
      watchState?: Record<string, unknown>;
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
          kind: r.kind ?? 'drop',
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
    rmSync(join(home, 'watch.json'), { force: true });
    if (opts.watchState) {
      writeFileSync(join(home, 'watch.json'), JSON.stringify(opts.watchState));
    }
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
      fn('tick_edit'),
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
      answers: lines('drop-answers'),
      areaDrops: lines('area-drops')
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
    for (const name of ['drop_edit', 'tick_edit', 'drop_write', 'drop_pass']) {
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

  describe('a desk done', () => {
    const DONE = [
      '**Agent: PR ready**: https://github.com/codeware-sthlm/cdwr/pull/1',
      '',
      'Hand-off checklist:',
      '- [ ] set the DNS',
      '- [ ] rotate key',
      '',
      'Before the merge, Håkan:',
      '- [ ] enable the flag',
      '',
      'Apply list:',
      '- [ ] scale cdwr-cms 2 · refused: no machines',
      '- [ ] restart cdwr-cms'
    ].join('\n');
    const ticked = (text: string, item: string) =>
      text.replace(`- [ ] ${item}`, `- [x] ${item}`);
    const done = (
      item: string,
      section: 'handoff' | 'before' = 'handoff',
      ticket = 'COD-7'
    ) => ({
      id: 5,
      kind: 'done' as const,
      args: { ticket, item, section }
    });
    // The same text in the hand-off checklist and before the merge, in either order
    const TWICE = (first: 'handoff' | 'before') => {
      const handoff = ['Hand-off checklist:', '- [ ] check it'];
      const before = ['Before the merge, Håkan:', '- [ ] check it'];
      return [
        '**Agent: PR ready**: https://github.com/codeware-sthlm/cdwr/pull/1',
        '',
        ...(first === 'handoff' ? handoff : before),
        '',
        ...(first === 'handoff' ? before : handoff)
      ].join('\n');
    };
    /** The body with the box of line $n (0-based) ticked */
    const tickedLine = (text: string, n: number) =>
      text
        .split('\n')
        .map((l, i) => (i === n ? l.replace('[ ]', '[x]') : l))
        .join('\n');
    const OPEN = { 'COD-7': { pr: 1, state: 'open' } };
    const started = (text = DONE) => node(text, { state: { type: 'started' } });

    it('ticks the line, acks it applied and writes an activity row', () => {
      const r = drop([node(DONE)], {
        rows: [done('set the DNS')],
        live: DONE
      });
      expect(r.updates).toEqual([
        { id: READY, body: ticked(DONE, 'set the DNS') }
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
        change: 'ticked "set the DNS" on COD-7 from the desk (mac)'
      });
      expect(r.areaDrops).toEqual([]);
      expect(r.notes).toContain('desk command 5 (done): applied');
    });

    it.each([
      [
        'the ticket is not Done and no PR is open',
        started(),
        'set the DNS',
        'handoff' as const,
        undefined,
        'the ticket is not Done'
      ],
      [
        'the ticket is not Done, its PR is open and the item is not due before the merge',
        started(),
        'set the DNS',
        'handoff' as const,
        OPEN,
        'the ticket is not Done'
      ],
      [
        'the ticket is not Done and its PR is merged',
        started(),
        'enable the flag',
        'before' as const,
        { 'COD-7': { pr: 1, state: 'merged' } },
        'the ticket is not Done'
      ],
      [
        'the ticket is not Done and its PR is closed',
        started(),
        'enable the flag',
        'before' as const,
        { 'COD-7': { pr: 1, state: 'closed' } },
        'the ticket is not Done'
      ],
      [
        'the ticket is not watched',
        node(DONE, { identifier: 'COD-8' }),
        'set the DNS',
        'handoff' as const,
        undefined,
        'COD-7 is not watched'
      ],
      [
        'it has no PR-ready comment',
        node(DONE, { comments: { nodes: [] } }),
        'set the DNS',
        'handoff' as const,
        undefined,
        'no PR-ready comment'
      ],
      [
        'no open line reads the text any more',
        node(DONE),
        'unknown item',
        'handoff' as const,
        undefined,
        'no open item reads that any more'
      ],
      [
        'no open line reads the text, and the ticket is not Done',
        started(),
        'unknown item',
        'handoff' as const,
        undefined,
        'no open item reads that any more'
      ],
      [
        'the text is in the other block',
        node(DONE),
        'enable the flag',
        'handoff' as const,
        undefined,
        'no open item reads that any more'
      ],
      [
        'the item is an Apply list item',
        node(DONE),
        'scale cdwr-cms 2',
        'handoff' as const,
        undefined,
        'not a hand-off: the scheduler applies Apply list items'
      ],
      [
        'the item is a pending Apply list item',
        node(DONE),
        'restart cdwr-cms',
        'before' as const,
        undefined,
        'not a hand-off: the scheduler applies Apply list items'
      ],
      [
        'the item is an Apply list item, and the ticket is not Done',
        started(),
        'restart cdwr-cms',
        'handoff' as const,
        OPEN,
        'not a hand-off: the scheduler applies Apply list items'
      ]
    ])('is refused when %s', (_name, n, item, section, watchState, why) => {
      const r = drop([n], {
        rows: [done(item, section)],
        live: DONE,
        ...(watchState ? { watchState } : {})
      });
      expect(r.updates).toEqual([]);
      expect(r.patches[0]?.body).toMatchObject({
        status: 'refused',
        note: why
      });
      expect(r.upserts[0]?.['change']).toBe(
        `done refused from the desk (mac): ${why}`
      );
    });

    it.each([
      ['handoff' as const, 'handoff' as const, 3],
      ['before' as const, 'handoff' as const, 6],
      ['handoff' as const, 'before' as const, 6],
      ['before' as const, 'before' as const, 3]
    ])(
      'ticks the line of the block named when both read the same (first %s, asked %s)',
      (first, section, line) => {
        const text = TWICE(first);
        const r = drop([node(text)], {
          rows: [done('check it', section)],
          live: text
        });
        expect(r.updates).toEqual([
          { id: READY, body: tickedLine(text, line) }
        ]);
      }
    );

    it('ticks a before-merge twin on an open PR and leaves the hand-off one', () => {
      const text = TWICE('handoff');
      const r = drop([node(text, { state: { type: 'started' } })], {
        rows: [done('check it', 'before')],
        live: text,
        watchState: OPEN
      });
      expect(r.updates).toEqual([{ id: READY, body: tickedLine(text, 6) }]);
    });

    it('refuses the hand-off twin of a ticket that is not Done, though its PR is open', () => {
      const text = TWICE('before');
      const r = drop([node(text, { state: { type: 'started' } })], {
        rows: [done('check it', 'handoff')],
        live: text,
        watchState: OPEN
      });
      expect(r.updates).toEqual([]);
      expect(r.patches[0]?.body).toMatchObject({
        status: 'refused',
        note: 'the ticket is not Done'
      });
    });

    it('counts a PR whose state is missing or null as open', () => {
      for (const entry of [{ pr: 1 }, { pr: 1, state: null }]) {
        const r = drop([started()], {
          rows: [done('enable the flag', 'before')],
          live: DONE,
          watchState: { 'COD-7': entry }
        });
        expect(r.updates).toEqual([
          { id: READY, body: ticked(DONE, 'enable the flag') }
        ]);
      }
    });

    it('ticks an item due before the merge on an open PR of a ticket that is not Done', () => {
      const r = drop([started()], {
        rows: [done('enable the flag', 'before')],
        live: DONE,
        watchState: OPEN
      });
      expect(r.updates).toEqual([
        { id: READY, body: ticked(DONE, 'enable the flag') }
      ]);
      expect(r.patches[0]?.body).toMatchObject({ status: 'applied' });
      // The ticket is still in review: its label stays
      expect(r.calls.map((c) => c.kind)).toEqual(['update']);
    });

    it('goes back to pending when Linear does not take the edit', () => {
      const r = drop([node(DONE)], {
        rows: [done('set the DNS')],
        live: DONE,
        fail: ['fail-update']
      });
      expect(r.patches.map((p) => p.body)).toEqual([
        expect.objectContaining({ status: 'applied' }),
        { status: 'pending', applied_at: null, note: null }
      ]);
      expect(r.upserts).toEqual([]);
    });

    it('stays pending, unacked, when the comment was not read', () => {
      const r = drop([node(DONE)], {
        rows: [done('set the DNS')],
        unread: true
      });
      expect(r.patches).toEqual([]);
      expect(r.upserts).toEqual([]);
    });

    it('takes agent:review out when nothing is left', () => {
      const r = drop([node(ONE)], { rows: [done('set the DNS')], live: ONE });
      expect(r.calls.map((c) => c.kind)).toEqual(['update', 'unlabel']);
      expect(r.calls[1]?.vars).toEqual({ id: 'uuid-7', remove: ['l-review'] });
    });

    it('keeps agent:review while a hand-off is left', () => {
      const r = drop([node(DONE)], {
        rows: [done('set the DNS')],
        live: DONE
      });
      expect(r.calls.map((c) => c.kind)).toEqual(['update']);
    });

    it('keeps agent:review while a step due before the merge is left', () => {
      const text = [
        '**Agent: PR ready**: https://github.com/codeware-sthlm/cdwr/pull/1',
        '',
        'Hand-off checklist:',
        '- [ ] set the DNS',
        '',
        'Before the merge, Håkan:',
        '- [ ] enable the flag'
      ].join('\n');
      const r = drop([node(text)], {
        rows: [done('set the DNS')],
        live: text
      });
      expect(r.updates).toEqual([
        { id: READY, body: ticked(text, 'set the DNS') }
      ]);
      expect(r.calls.map((c) => c.kind)).toEqual(['update']);
    });

    it('keeps agent:review while the deploy hold keeps it', () => {
      const r = drop([node(ONE)], {
        rows: [done('set the DNS')],
        live: ONE,
        watchState: {
          'COD-7': {
            pr: 1,
            state: 'merged',
            autoMerge: { tries: 1 },
            deploy: { state: 'failure' }
          }
        }
      });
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

// Yes and No on a suggestion card: the comment first, then agent:ready or the cancel
describe('desk.sh idea_pass', () => {
  const fn = (name: string) =>
    `${DESK}\n${SCRIPT}`.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;

  const issue = (
    labels: string[] = ['agent-idea'],
    over: Record<string, unknown> = {}
  ) => ({
    id: 'uuid-9',
    identifier: 'COD-9',
    team: { key: 'COD' },
    state: { type: 'backlog' },
    labels: { nodes: labels.map((name) => ({ name })) },
    ...over
  });
  const answer = (i: unknown) => ({
    data: {
      issue: i,
      issueLabels: { nodes: [{ id: 'l-ready', team: { key: 'COD' } }] },
      teams: {
        nodes: [
          {
            states: {
              nodes: [
                {
                  id: 's-dup',
                  name: 'Duplicate',
                  type: 'canceled',
                  position: 1
                },
                {
                  id: 's-canc',
                  name: 'Canceled',
                  type: 'canceled',
                  position: 2
                },
                { id: 's-todo', name: 'Todo', type: 'unstarted', position: 0 }
              ]
            }
          }
        ]
      }
    }
  });

  type Opts = {
    kind?: 'idea-accept' | 'idea-decline';
    args?: Record<string, unknown>;
    ageSecs?: number;
    read?: unknown;
    fail?: Array<'comment' | 'update'>;
    resetEmpty?: boolean;
  };
  const run = (opts: Opts = {}) => {
    const kind = opts.kind ?? 'idea-accept';
    writeFileSync(
      join(home, 'rows.json'),
      JSON.stringify([
        {
          id: 5,
          at: new Date(Date.now() - (opts.ageSecs ?? 60) * 1000)
            .toISOString()
            .replace('Z', '+00:00'),
          kind,
          args:
            opts.args ??
            (kind === 'idea-accept'
              ? { ticket: 'COD-9' }
              : { ticket: 'COD-9', word: 'not worth it' }),
          actor: 'mac'
        }
      ])
    );
    writeFileSync(
      join(home, 'read.json'),
      JSON.stringify(opts.read ?? answer(issue()))
    );
    for (const f of ['fail-comment', 'fail-update', 'reset-empty']) {
      rmSync(join(home, f), { force: true });
    }
    if (opts.resetEmpty) writeFileSync(join(home, 'reset-empty'), '');
    for (const f of opts.fail ?? []) writeFileSync(join(home, `fail-${f}`), '');
    for (const f of ['calls', 'patches', 'upserts', 'notes', 'records']) {
      rmSync(join(home, f), { force: true });
    }
    const script = [
      `HOME_DIR="${home}"; DESK_STALE_SECS=7200`,
      'IDEA_READ=IDEAREAD; CLOSE_COMMENT=COMMENT; LABEL_PART=LABEL; CLOSE_PARENT=CANCEL',
      'telemetry_on() { return 0; }',
      'telemetry_host() { print nuc; }',
      `supabase_select() { print -r -- "$2" > "${home}/query"; cat "${home}/rows.json"; }`,
      'supabase_patch() {',
      '  local id="${2#id=eq.}"; id="${id%%&*}"',
      `  print -r -- "$1|$2|$3" >> "${home}/patches"`,
      `  if [[ -e "${home}/reset-empty" && "$3" == *'"pending"'* ]]; then print -r -- '[]'; return 0; fi`,
      '  print -r -- "[{\\"id\\":$id}]"',
      '}',
      `supabase_upsert() { print -r -- "$1|$2|$3|$4" >> "${home}/upserts"; }`,
      `note() { print -r -- "$*" >> "${home}/notes"; }`,
      `record() { print -r -- "$*" >> "${home}/records"; }`,
      'linear() {',
      '  case "$1" in',
      `    IDEAREAD) print -r -- "read $2" >> "${home}/calls"; cat "${home}/read.json" ;;`,
      `    COMMENT) print -r -- "comment $2" >> "${home}/calls"; [[ -e "${home}/fail-comment" ]] && print '{}' || print -r -- '{"data":{"commentCreate":{"success":true}}}' ;;`,
      `    LABEL) print -r -- "label $2" >> "${home}/calls"; [[ -e "${home}/fail-update" ]] && print '{}' || print -r -- '{"data":{"issueUpdate":{"success":true}}}' ;;`,
      `    CANCEL) print -r -- "cancel $2" >> "${home}/calls"; [[ -e "${home}/fail-update" ]] && print '{}' || print -r -- '{"data":{"issueUpdate":{"success":true}}}' ;;`,
      '  esac',
      '}',
      fn('idea_pass'),
      'idea_pass'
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
        vars: JSON.parse(l.slice(at + 1)) as Record<string, string>
      };
    });
    return {
      stderr: result.stderr,
      calls,
      writes: calls.filter((c) => c.kind !== 'read'),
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
      records: lines('records'),
      query: existsSync(join(home, 'query'))
        ? readFileSync(join(home, 'query'), 'utf8')
        : ''
    };
  };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'idea-pass-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it("is found in run.sh and reads this host's pending idea commands", () => {
    expect(fn('idea_pass')).toContain('idea_pass()');
    const r = run();
    expect(r.query).toContain('host=eq.nuc&status=eq.pending');
    expect(r.query).toContain('kind=in.(idea-accept,idea-decline)');
  });

  it('accept: acks applied, comments, then adds agent:ready, with an activity row', () => {
    const r = run();
    expect(r.patches[0].query).toBe('id=eq.5&status=eq.pending');
    expect(r.patches[0].body).toMatchObject({ status: 'applied', note: null });
    expect(r.writes).toEqual([
      {
        kind: 'comment',
        vars: { id: 'uuid-9', body: '**Agent: accepted on the desk** mac' }
      },
      { kind: 'label', vars: { id: 'uuid-9', label: 'l-ready' } }
    ]);
    expect(r.patches).toHaveLength(1);
    expect(r.upserts).toEqual([
      expect.objectContaining({
        event_id: 'desk:5',
        ticket: 'COD-9',
        actor: 'human',
        change: 'accepted COD-9 from the desk (mac), agent:ready'
      })
    ]);
  });

  it('decline: the comment carries the word and the cancel uses the Canceled state', () => {
    const r = run({ kind: 'idea-decline' });
    expect(r.patches[0].body).toMatchObject({ status: 'applied' });
    expect(r.writes).toEqual([
      {
        kind: 'comment',
        vars: {
          id: 'uuid-9',
          body: '**Agent: declined on the desk** not worth it (mac)'
        }
      },
      { kind: 'cancel', vars: { id: 'uuid-9', state: 's-canc' } }
    ]);
    expect(r.upserts[0]).toMatchObject({
      change: 'declined COD-9 from the desk (mac): not worth it'
    });
  });

  it.each([
    [
      'already has agent:ready',
      answer(issue(['agent-idea', 'agent:ready'])),
      'already decided: agent:ready'
    ],
    [
      'is canceled',
      answer(issue(['agent-idea'], { state: { type: 'canceled' } })),
      'already closed'
    ],
    [
      'is not an agent-idea ticket',
      answer(issue(['bug'])),
      'not an agent-idea ticket'
    ],
    ['does not exist', answer(null), 'no such ticket']
  ])('refuses when the ticket %s', (_name, read, why) => {
    const r = run({ read });
    expect(r.writes).toEqual([]);
    expect(r.patches).toHaveLength(1);
    expect(r.patches[0].body).toMatchObject({ status: 'refused', note: why });
    expect(r.upserts[0]['change']).toBe(
      `idea-accept refused from the desk (mac): ${why}`
    );
  });

  it('refuses a word the discard list does not have, without reading Linear', () => {
    const r = run({
      kind: 'idea-decline',
      args: { ticket: 'COD-9', word: 'whatever' }
    });
    expect(r.calls).toEqual([]);
    expect(r.patches[0].body).toMatchObject({
      status: 'refused',
      note: 'bad word'
    });
  });

  it('refuses a bad ticket and an expired row without reading Linear', () => {
    const bad = run({ args: { ticket: 'ABC-1' } });
    expect(bad.calls).toEqual([]);
    expect(bad.patches[0].body).toMatchObject({ note: 'bad ticket' });
    const old = run({ ageSecs: 3 * 3600 });
    expect(old.calls).toEqual([]);
    expect(old.patches[0].body).toMatchObject({
      status: 'refused',
      note: 'expired'
    });
  });

  it('leaves the row unpatched when Linear gives no issue answer', () => {
    const r = run({ read: {} });
    expect(r.writes).toEqual([]);
    expect(r.patches).toEqual([]);
    expect(r.upserts).toEqual([]);
    expect(r.notes.join('\n')).toContain('tried again next tick');
  });

  it('refuses a ticket Linear answers with an Entity not found error', () => {
    const r = run({
      read: {
        data: null,
        errors: [{ message: 'Entity not found: Issue' }]
      }
    });
    expect(r.writes).toEqual([]);
    expect(r.patches).toHaveLength(1);
    expect(r.patches[0].body).toMatchObject({
      status: 'refused',
      note: 'no such ticket'
    });
  });

  it('warns when the reset to pending after a failed comment finds no row', () => {
    const r = run({ fail: ['comment'], resetEmpty: true });
    expect(r.writes.map((c) => c.kind)).toEqual(['comment']);
    expect(r.patches).toHaveLength(2);
    expect(r.notes.join('\n')).toContain('warn: desk command 5');
    expect(r.records).toEqual([
      'warn COD-9 idea: command 5 reads applied, nothing written'
    ]);
  });

  it.each(['idea-accept', 'idea-decline'] as const)(
    'a comment Linear did not take puts %s back to pending and does not decide',
    (kind) => {
      const r = run({ kind, fail: ['comment'] });
      expect(r.writes.map((c) => c.kind)).toEqual(['comment']);
      expect(r.patches).toHaveLength(2);
      expect(r.patches[1].query).toBe('id=eq.5');
      expect(r.patches[1].body).toMatchObject({
        status: 'pending',
        applied_at: null
      });
      expect(r.upserts).toEqual([]);
    }
  );

  it.each([
    ['idea-accept', 'label', 'Linear did not take the label'],
    ['idea-decline', 'cancel', 'Linear did not take the cancel']
  ] as const)(
    'a %s Linear did not take after the comment is refused',
    (kind, write, why) => {
      const r = run({ kind, fail: ['update'] });
      expect(r.writes.map((c) => c.kind)).toEqual(['comment', write]);
      expect(r.patches[1].body).toMatchObject({ status: 'refused', note: why });
      expect(r.records.join('\n')).toContain(
        `COD-9 idea: ${why} after its comment`
      );
      expect(r.upserts[0]['change']).toBe(
        `${kind} refused from the desk (mac): ${why}`
      );
    }
  );
});

// Ready and Dismiss on the desk's tickets: checked, acked, commented, then agent:ready or the cancel
describe('desk.sh ready_pass and dismiss_pass', () => {
  const fn = (name: string) =>
    `${DESK}\n${SCRIPT}`.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;

  type Tk = {
    id: string;
    labels?: string[];
    state?: string;
    team?: string;
    missing?: boolean;
    dismissed?: boolean;
  };
  const tickets: Record<string, Tk> = {
    'COD-5': { id: 'uuid-5', labels: ['agent:review'] },
    'COD-6': { id: 'uuid-6', labels: ['bug'] },
    'COD-7': { id: 'uuid-7', state: 'completed' },
    'COD-8': { id: 'uuid-8', labels: ['enjinex'] },
    'COD-9': { id: 'uuid-9' },
    'COD-11': { id: 'uuid-11', labels: ['sentry', 'bug'] },
    'COD-12': { id: 'uuid-12', labels: ['sentry', 'agent:ready'] },
    'COD-13': { id: 'uuid-13', labels: ['sentry'], state: 'canceled' },
    'COD-14': { id: 'uuid-14', labels: ['sentry'], dismissed: true },
    'COD-15': { id: 'uuid-15', labels: ['sentry', 'nx-plugins'] }
  };
  const read = (t: Tk | undefined) => ({
    data: {
      issue:
        t === undefined || t.missing
          ? null
          : {
              id: t.id,
              team: { key: t.team ?? 'COD' },
              state: { type: t.state ?? 'backlog' },
              labels: { nodes: (t.labels ?? []).map((name) => ({ name })) },
              deskDismissed: { nodes: t.dismissed ? [{ id: 'c-1' }] : [] }
            },
      issueLabels: { nodes: [{ id: 'l-ready', team: { key: 'COD' } }] },
      teams: {
        nodes: [
          {
            states: {
              nodes: [
                {
                  id: 's-dup',
                  name: 'Duplicate',
                  type: 'canceled',
                  position: 1
                },
                {
                  id: 's-canc',
                  name: 'Canceled',
                  type: 'canceled',
                  position: 2
                }
              ]
            }
          }
        ]
      }
    }
  });

  const run = (
    pass: 'ready_pass' | 'dismiss_pass' | 'sentry_dismiss_pass',
    args: Record<string, unknown>,
    opts: {
      failComment?: string;
      pile?: string[] | 'unread';
      tickets?: Record<string, Tk>;
    } = {}
  ) => {
    writeFileSync(
      join(home, 'pile.json'),
      opts.pile === 'unread'
        ? ''
        : JSON.stringify(
            (opts.pile ?? Object.keys(tickets)).map((ticket) => ({ ticket }))
          )
    );
    writeFileSync(
      join(home, 'rows.json'),
      JSON.stringify([
        {
          id: 5,
          at: new Date(Date.now() - 60 * 1000)
            .toISOString()
            .replace('Z', '+00:00'),
          kind:
            pass === 'ready_pass'
              ? 'ready'
              : pass === 'sentry_dismiss_pass'
                ? 'sentry-dismiss'
                : 'dismiss-batch',
          args,
          actor: 'mac'
        }
      ])
    );
    for (const [key, t] of Object.entries({ ...tickets, ...opts.tickets })) {
      writeFileSync(join(home, `read-${key}`), JSON.stringify(read(t)));
    }
    writeFileSync(join(home, 'fail-comment'), opts.failComment ?? '');
    for (const f of ['calls', 'patches', 'upserts', 'deletes', 'notes']) {
      rmSync(join(home, f), { force: true });
    }
    const script = [
      `HOME_DIR="${home}"; DESK_STALE_SECS=7200`,
      'IDEA_READ=IDEAREAD; CLOSE_COMMENT=COMMENT; LABEL_PART=LABEL; CLOSE_PARENT=CANCEL',
      'telemetry_on() { return 0; }',
      'telemetry_host() { print nuc; }',
      `supabase_select() { if [[ "$1" == dismiss_pile ]]; then cat "${home}/pile.json"; else cat "${home}/rows.json"; fi; }`,
      `supabase_patch() { print -r -- "$1|$2|$3" >> "${home}/patches"; print -r -- '[{"id":5}]'; }`,
      `supabase_upsert() { print -r -- "$1|$2|$3|$4" >> "${home}/upserts"; }`,
      `supabase_delete() { print -r -- "$1|$2" >> "${home}/deletes"; }`,
      `note() { print -r -- "$*" >> "${home}/notes"; }`,
      'record() { :; }',
      'linear() {',
      '  case "$1" in',
      `    IDEAREAD) print -r -- "read $2" >> "${home}/calls"; f="${home}/read-$(jq -r .id <<<"$2")"; if [[ -e "$f" ]]; then cat "$f"; else print -r -- '{"data":{"issue":null}}'; fi ;;`,
      `    COMMENT) print -r -- "comment $2" >> "${home}/calls"; if [[ -s "${home}/fail-comment" && "$2" == *"$(<"${home}/fail-comment")"* ]]; then print '{}'; else print -r -- '{"data":{"commentCreate":{"success":true}}}'; fi ;;`,
      `    LABEL) print -r -- "label $2" >> "${home}/calls"; print -r -- '{"data":{"issueUpdate":{"success":true}}}' ;;`,
      `    CANCEL) print -r -- "cancel $2" >> "${home}/calls"; print -r -- '{"data":{"issueUpdate":{"success":true}}}' ;;`,
      '  esac',
      '}',
      fn('refine_read'),
      fn('desk_open_why'),
      fn(pass),
      pass
    ].join('\n');
    const result = spawnSync('zsh', ['-c', script], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '', HOME: home }
    });
    const lines = (name: string) =>
      existsSync(join(home, name))
        ? readFileSync(join(home, name), 'utf8').trim().split('\n')
        : [];
    const writes = lines('calls')
      .filter((l) => !l.startsWith('read '))
      .map((l) => {
        const at = l.indexOf(' ');
        return {
          kind: l.slice(0, at),
          vars: JSON.parse(l.slice(at + 1)) as Record<string, string>
        };
      });
    return {
      stderr: result.stderr,
      reads: lines('calls').filter((l) => l.startsWith('read ')).length,
      writes,
      patches: lines('patches').map((l) => {
        const [table, query, ...b] = l.split('|');
        return {
          table,
          query,
          body: JSON.parse(b.join('|')) as Record<string, unknown>
        };
      }),
      deletes: lines('deletes'),
      upserts: lines('upserts').map(
        (l) =>
          JSON.parse(l.split('|').slice(2, -1).join('|')) as Record<
            string,
            unknown
          >
      ),
      notes: lines('notes')
    };
  };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'ready-pass-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('ready: comments first, then adds agent:ready, with an activity row', () => {
    const r = run('ready_pass', { ticket: 'COD-9' });
    expect(r.patches[0].query).toBe('id=eq.5&status=eq.pending');
    expect(r.patches[0].body).toMatchObject({ status: 'applied', note: null });
    expect(r.writes).toEqual([
      {
        kind: 'comment',
        vars: { id: 'uuid-9', body: '**Agent: made ready on the desk** mac' }
      },
      { kind: 'label', vars: { id: 'uuid-9', label: 'l-ready' } }
    ]);
    expect(r.upserts[0]).toMatchObject({
      event_id: 'desk:5',
      ticket: 'COD-9',
      change: 'made COD-9 ready from the desk (mac), agent:ready'
    });
  });

  it.each([
    ['carries an agent: label', 'COD-5', 'COD-5 has agent:review'],
    ['is closed', 'COD-7', 'COD-7 is closed'],
    ['belongs to another repo', 'COD-8', "COD-8 is another repo's ticket"],
    ['does not exist', 'COD-99', 'COD-99 does not exist']
  ])('ready is refused when the ticket %s', (_name, ticket, why) => {
    const r = run('ready_pass', { ticket });
    expect(r.writes).toEqual([]);
    expect(r.patches).toHaveLength(1);
    expect(r.patches[0].body).toMatchObject({ status: 'refused', note: why });
    expect(r.upserts[0]['change']).toBe(
      `ready refused from the desk (mac): ${why}`
    );
  });

  it('ready: a comment Linear did not take puts the command back to pending', () => {
    const r = run('ready_pass', { ticket: 'COD-9' }, { failComment: 'ready' });
    expect(r.writes.map((c) => c.kind)).toEqual(['comment']);
    expect(r.patches[1].body).toMatchObject({ status: 'pending' });
    expect(r.upserts).toEqual([]);
  });

  it('dismiss-batch: comments and cancels two items, then clears them from the pile', () => {
    const r = run('dismiss_pass', {
      items: [
        { ticket: 'COD-6', reason: 'stale' },
        { ticket: 'COD-9', reason: 'superseded' }
      ]
    });
    expect(r.patches).toHaveLength(1);
    expect(r.patches[0].body).toMatchObject({ status: 'applied', note: null });
    expect(r.writes).toEqual([
      {
        kind: 'comment',
        vars: {
          id: 'uuid-6',
          body: '**Agent: dismissed on the desk** stale (mac)'
        }
      },
      { kind: 'cancel', vars: { id: 'uuid-6', state: 's-canc' } },
      {
        kind: 'comment',
        vars: {
          id: 'uuid-9',
          body: '**Agent: dismissed on the desk** superseded (mac)'
        }
      },
      { kind: 'cancel', vars: { id: 'uuid-9', state: 's-canc' } }
    ]);
    expect(r.deletes).toEqual(['dismiss_pile|ticket=in.(COD-6,COD-9)']);
    expect(r.upserts[0]).toMatchObject({
      change: 'dismissed COD-6, COD-9 from the desk (mac)'
    });
  });

  it('dismiss-batch: a refused item does not stop the others and is listed in the note', () => {
    const r = run('dismiss_pass', {
      items: [
        { ticket: 'COD-5', reason: 'stale' },
        { ticket: 'COD-9', reason: 'stale' },
        { ticket: 'COD-7', reason: 'stale' }
      ]
    });
    expect(r.patches[0].body).toMatchObject({
      status: 'applied',
      note: 'refused: COD-5 has agent:review; COD-7 is closed'
    });
    expect(r.writes.map((c) => c.kind)).toEqual(['comment', 'cancel']);
    expect(r.writes[0].vars['id']).toBe('uuid-9');
    expect(r.deletes).toEqual(['dismiss_pile|ticket=in.(COD-9)']);
  });

  it('dismiss-batch: refused when no item can be dismissed, with nothing written or deleted', () => {
    const r = run('dismiss_pass', {
      items: [
        { ticket: 'COD-5', reason: 'stale' },
        { ticket: 'COD-7', reason: 'stale' }
      ]
    });
    expect(r.writes).toEqual([]);
    expect(r.deletes).toEqual([]);
    expect(r.patches).toHaveLength(1);
    expect(r.patches[0].body).toMatchObject({
      status: 'refused',
      note: 'refused: COD-5 has agent:review; COD-7 is closed'
    });
  });

  it('dismiss-batch: an item whose comment Linear did not take is refused after the ack, the rest go on', () => {
    const r = run(
      'dismiss_pass',
      {
        items: [
          { ticket: 'COD-6', reason: 'first' },
          { ticket: 'COD-9', reason: 'second' }
        ]
      },
      { failComment: 'first' }
    );
    expect(r.writes.map((c) => c.vars['id'])).toEqual([
      'uuid-6',
      'uuid-9',
      'uuid-9'
    ]);
    expect(r.deletes).toEqual(['dismiss_pile|ticket=in.(COD-9)']);
    expect(r.patches[1].body).toMatchObject({
      status: 'applied',
      note: 'refused: COD-6: Linear did not take the comment'
    });
  });

  it('dismiss-batch: an item taken off the pile after Apply is refused and never written', () => {
    const r = run(
      'dismiss_pass',
      {
        items: [
          { ticket: 'COD-6', reason: 'stale' },
          { ticket: 'COD-9', reason: 'stale' }
        ]
      },
      { pile: ['COD-9'] }
    );
    expect(r.writes.map((c) => c.vars['id'])).toEqual(['uuid-9', 'uuid-9']);
    expect(r.reads).toBe(1);
    expect(r.patches[0].body).toMatchObject({
      status: 'applied',
      note: 'refused: COD-6 is no longer on the pile'
    });
    expect(r.deletes).toEqual(['dismiss_pile|ticket=in.(COD-9)']);
  });

  it('dismiss-batch: an unread pile leaves the command pending untouched', () => {
    const r = run(
      'dismiss_pass',
      { items: [{ ticket: 'COD-9', reason: 'stale' }] },
      { pile: 'unread' }
    );
    expect(r.writes).toEqual([]);
    expect(r.patches).toEqual([]);
    expect(r.notes[0]).toContain('the pile was not read');
  });

  it('dismiss-batch: a ticket that already has its dismissal comment is only cancelled', () => {
    const r = run(
      'dismiss_pass',
      { items: [{ ticket: 'COD-10', reason: 'stale' }] },
      {
        pile: ['COD-10'],
        tickets: { 'COD-10': { id: 'uuid-10', dismissed: true } }
      }
    );
    expect(r.writes).toEqual([
      { kind: 'cancel', vars: { id: 'uuid-10', state: 's-canc' } }
    ]);
    expect(r.deletes).toEqual(['dismiss_pile|ticket=in.(COD-10)']);
  });

  it('sentry-dismiss: comments, cancels, deletes the snooze and writes an activity row', () => {
    const r = run('sentry_dismiss_pass', {
      ticket: 'COD-11',
      reason: "won't fix"
    });
    expect(r.patches).toHaveLength(1);
    expect(r.patches[0].body).toMatchObject({ status: 'applied', note: null });
    expect(r.writes).toEqual([
      {
        kind: 'comment',
        vars: {
          id: 'uuid-11',
          body: "**Agent: dismissed on the desk** won't fix (mac)"
        }
      },
      { kind: 'cancel', vars: { id: 'uuid-11', state: 's-canc' } }
    ]);
    expect(r.deletes).toEqual(['snoozes|ticket=eq.COD-11']);
    expect(r.upserts[0]).toMatchObject({
      event_id: 'desk:5',
      ticket: 'COD-11',
      change: "dismissed COD-11 from the desk (mac): won't fix"
    });
  });

  it.each([
    ['is not a sentry ticket', 'COD-6', 'COD-6 is not a sentry ticket'],
    ["is another repo's", 'COD-15', "COD-15 is another repo's ticket"],
    ['carries an agent: label', 'COD-12', 'COD-12 has agent:ready'],
    ['is closed', 'COD-13', 'COD-13 is closed'],
    ['does not exist', 'COD-99', 'COD-99 does not exist']
  ])('sentry-dismiss is refused when the ticket %s', (_name, ticket, why) => {
    const r = run('sentry_dismiss_pass', { ticket, reason: 'expected' });
    expect(r.writes).toEqual([]);
    expect(r.deletes).toEqual([]);
    expect(r.patches).toHaveLength(1);
    expect(r.patches[0].body).toMatchObject({ status: 'refused', note: why });
    expect(r.upserts[0]['change']).toBe(
      `sentry-dismiss refused from the desk (mac): ${why}`
    );
  });

  it('sentry-dismiss: a reason outside the three words is refused without a read', () => {
    const r = run('sentry_dismiss_pass', {
      ticket: 'COD-11',
      reason: 'whatever'
    });
    expect(r.reads).toBe(0);
    expect(r.writes).toEqual([]);
    expect(r.patches[0].body).toMatchObject({
      status: 'refused',
      note: 'bad reason'
    });
  });

  it('sentry-dismiss: a ticket that already has its dismissal comment is only cancelled', () => {
    const r = run('sentry_dismiss_pass', {
      ticket: 'COD-14',
      reason: 'not a bug'
    });
    expect(r.writes).toEqual([
      { kind: 'cancel', vars: { id: 'uuid-14', state: 's-canc' } }
    ]);
    expect(r.deletes).toEqual(['snoozes|ticket=eq.COD-14']);
  });

  it('sentry-dismiss: a comment Linear did not take puts the command back to pending', () => {
    const r = run(
      'sentry_dismiss_pass',
      { ticket: 'COD-11', reason: 'expected' },
      { failComment: 'expected' }
    );
    expect(r.writes.map((c) => c.kind)).toEqual(['comment']);
    expect(r.patches[1].body).toMatchObject({ status: 'pending' });
    expect(r.deletes).toEqual([]);
    expect(r.upserts).toEqual([]);
  });
});

// The host wakes a Sentry card snoozed "until it recurs": the ticket closed, or Sentry saw the issue again
describe('desk.sh sentry_wake_pass', () => {
  const fn = (name: string) =>
    `${DESK}\n${SCRIPT}`.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;

  const iso = (ago: number) => new Date(Date.now() - ago * 60_000);
  // event_at as Supabase prints it, with microseconds and an offset
  const EVENT_AT = () => iso(60).toISOString().replace('Z', '123+00:00');

  type Opts = {
    rows?: unknown;
    tickets?: Record<
      string,
      {
        state?: string;
        title?: string;
        gone?: boolean;
        notFound?: boolean;
        labels?: string[];
      }
    >;
    triage?: Record<string, unknown>;
    lastSeen?: Record<string, string>;
    stamp?: number;
    fetchFails?: boolean;
  };

  const run = (opts: Opts = {}) => {
    const rows = opts.rows ?? [{ ticket: 'COD-1', event_at: EVENT_AT() }];
    const tickets = opts.tickets ?? { 'COD-1': {} };
    writeFileSync(join(home, 'rows.json'), JSON.stringify(rows));
    for (const [key, t] of Object.entries(tickets)) {
      writeFileSync(
        join(home, `read-${key}`),
        JSON.stringify(
          t.notFound
            ? { data: null, errors: [{ message: 'Entity not found: Issue' }] }
            : {
                data: {
                  issue: t.gone
                    ? null
                    : {
                        identifier: key,
                        title: t.title ?? 'A title',
                        state: { type: t.state ?? 'backlog' },
                        labels: {
                          nodes: (t.labels ?? []).map((name) => ({ name }))
                        }
                      }
                }
              }
        )
      );
    }
    if (opts.triage) {
      writeFileSync(
        join(home, 'sentry-triage.json'),
        JSON.stringify(opts.triage)
      );
    }
    writeFileSync(
      join(home, 'issues-out.json'),
      JSON.stringify({
        issues: Object.fromEntries(
          Object.entries(opts.lastSeen ?? {}).map(([id, lastSeen]) => [
            id,
            { issue: { lastSeen } }
          ])
        )
      })
    );
    if (opts.stamp !== undefined) {
      writeFileSync(join(home, 'sentry-wake-at'), String(opts.stamp));
    }
    const script = [
      `HOME_DIR="${home}"; SENTRY_WAKE_READ=WAKEREAD`,
      'telemetry_on() { return 0; }',
      'telemetry_host() { print nuc; }',
      `supabase_select() { print -r -- "$1|$2" >> "${home}/selects"; cat "${home}/rows.json"; }`,
      `supabase_upsert() { print -r -- "$1|$2|$3|$4" >> "${home}/upserts"; }`,
      `supabase_delete() { print -r -- "$1|$2" >> "${home}/deletes"; }`,
      `note() { print -r -- "$*" >> "${home}/notes"; }`,
      `linear() { print -r -- "read $2" >> "${home}/calls"; f="${home}/read-$(jq -r .id <<<"$2")"; if [[ -e "$f" ]]; then cat "$f"; else print -r -- '{}'; fi; }`,
      'triage_fetch() {',
      `  print -r -- "$1|$2" >> "${home}/fetches"`,
      `  print -r -- "$AGENT_QUEUE_TRIAGE_FETCH_DEADLINE" >> "${home}/deadlines"`,
      opts.fetchFails
        ? '  print -r -- "timed out after 120s"; return 1'
        : `  mkdir -p "$2"; cp "${home}/issues-out.json" "$2/issues.json"; print -r -- '{"written":1,"ok":[],"failed":[]}'`,
      '}',
      fn('refine_read'),
      fn('sentry_wake_activity'),
      fn('sentry_wake_pass'),
      'sentry_wake_pass'
    ].join('\n');
    const result = spawnSync('zsh', ['-c', script], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '', HOME: home }
    });
    const lines = (name: string) =>
      existsSync(join(home, name))
        ? readFileSync(join(home, name), 'utf8').trim().split('\n')
        : [];
    return {
      stderr: result.stderr,
      selects: lines('selects'),
      reads: lines('calls'),
      fetches: lines('fetches'),
      deadlines: lines('deadlines'),
      deletes: lines('deletes'),
      upserts: lines('upserts').map(
        (l) =>
          JSON.parse(l.split('|').slice(2, -1).join('|')) as Record<
            string,
            unknown
          >
      ),
      notes: lines('notes'),
      stamped: existsSync(join(home, 'sentry-wake-at'))
        ? readFileSync(join(home, 'sentry-wake-at'), 'utf8').trim()
        : ''
    };
  };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'sentry-wake-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const nowSecs = () => Math.floor(Date.now() / 1000);
  const triage = { 'CMS-2Z': { ticket: 'COD-1' } };

  it('wakes a snooze when Sentry saw the issue after the press', () => {
    const r = run({
      triage,
      lastSeen: { 'CMS-2Z': iso(10).toISOString() }
    });
    expect(r.fetches).toEqual([`CMS-2Z|${home}/sentry-wake-in`]);
    expect(r.deletes).toEqual(['snoozes|ticket=eq.COD-1&kind=eq.sentry']);
    expect(r.upserts[0]).toMatchObject({
      ticket: 'COD-1',
      actor: 'agent',
      change: 'woke COD-1: CMS-2Z seen again',
      host: 'nuc'
    });
    expect(String(r.upserts[0]['event_id'])).toMatch(/^sentry-wake:COD-1:\d+$/);
    expect(r.selects).toEqual([
      'snoozes|kind=eq.sentry&select=ticket,event_at'
    ]);
    expect(Number(r.stamped)).toBeGreaterThanOrEqual(nowSecs() - 5);
  });

  it('keeps a snooze when Sentry has not seen the issue since', () => {
    const r = run({
      triage,
      lastSeen: { 'CMS-2Z': iso(120).toISOString() }
    });
    expect(r.fetches).toHaveLength(1);
    expect(r.deletes).toEqual([]);
    expect(r.upserts).toEqual([]);
  });

  it('wakes a snooze whose ticket is closed, without a Sentry read', () => {
    const r = run({ tickets: { 'COD-1': { state: 'canceled' } } });
    expect(r.fetches).toEqual([]);
    expect(r.deletes).toEqual(['snoozes|ticket=eq.COD-1&kind=eq.sentry']);
    expect(r.upserts[0]['change']).toBe('woke COD-1: ticket closed');
  });

  it('reads Sentry with a 30 second deadline', () => {
    const r = run({ triage, lastSeen: { 'CMS-2Z': iso(120).toISOString() } });
    expect(r.deadlines).toEqual(['30']);
  });

  it('wakes a snooze whose ticket Linear does not know', () => {
    const r = run({ tickets: { 'COD-1': { notFound: true } } });
    expect(r.fetches).toEqual([]);
    expect(r.deletes).toEqual(['snoozes|ticket=eq.COD-1&kind=eq.sentry']);
    expect(r.upserts[0]['change']).toBe('woke COD-1: ticket closed');
  });

  it('wakes a snooze whose ticket the queue holds, without a Sentry read', () => {
    const r = run({
      tickets: { 'COD-1': { labels: ['sentry', 'agent:ready'] } },
      triage
    });
    expect(r.fetches).toEqual([]);
    expect(r.deletes).toEqual(['snoozes|ticket=eq.COD-1&kind=eq.sentry']);
    expect(r.upserts[0]['change']).toBe('woke COD-1: ticket has agent:ready');
  });

  it('wakes a snooze whose ticket is gone', () => {
    const r = run({ tickets: { 'COD-1': { gone: true } } });
    expect(r.deletes).toEqual(['snoozes|ticket=eq.COD-1&kind=eq.sentry']);
    expect(r.upserts[0]['change']).toBe('woke COD-1: ticket closed');
  });

  it('is held by a stamp under ten minutes old, and runs again after it', () => {
    const held = run({ stamp: nowSecs() - 300 });
    expect(held.selects).toEqual([]);
    expect(held.reads).toEqual([]);
    rmSync(join(home, 'selects'), { force: true });
    const again = run({
      stamp: nowSecs() - 601,
      tickets: { 'COD-1': { state: 'completed' } }
    });
    expect(again.deletes).toEqual(['snoozes|ticket=eq.COD-1&kind=eq.sentry']);
  });

  it('does nothing, and does not stamp, without sentry snoozes', () => {
    const r = run({ rows: [] });
    expect(r.reads).toEqual([]);
    expect(r.fetches).toEqual([]);
    expect(r.stamped).toBe('');
  });

  it('takes the short id from the title when sentry-triage.json lacks it', () => {
    const r = run({
      tickets: { 'COD-1': { title: 'CMS-31: TypeError in render' } },
      lastSeen: { 'CMS-31': iso(10).toISOString() }
    });
    expect(r.fetches).toEqual([`CMS-31|${home}/sentry-wake-in`]);
    expect(r.deletes).toEqual(['snoozes|ticket=eq.COD-1&kind=eq.sentry']);
  });

  it('takes the short id from prev.ticket in sentry-triage.json', () => {
    const r = run({
      triage: { 'CMS-9': { ticket: 'COD-7', prev: { ticket: 'COD-1' } } },
      lastSeen: { 'CMS-9': iso(10).toISOString() }
    });
    expect(r.fetches).toEqual([`CMS-9|${home}/sentry-wake-in`]);
    expect(r.deletes).toEqual(['snoozes|ticket=eq.COD-1&kind=eq.sentry']);
  });

  it('skips a ticket with no short id', () => {
    const r = run();
    expect(r.fetches).toEqual([]);
    expect(r.deletes).toEqual([]);
    expect(r.notes.join('\n')).toContain('COD-1 has no Sentry short id');
  });

  it('reads Sentry once for every open ticket', () => {
    const r = run({
      rows: [
        { ticket: 'COD-1', event_at: EVENT_AT() },
        { ticket: 'COD-2', event_at: EVENT_AT() }
      ],
      tickets: { 'COD-1': {}, 'COD-2': {} },
      triage: { 'CMS-2Z': { ticket: 'COD-1' }, 'CMS-30': { ticket: 'COD-2' } },
      lastSeen: {
        'CMS-2Z': iso(10).toISOString(),
        'CMS-30': iso(120).toISOString()
      }
    });
    expect(r.fetches).toEqual([`CMS-2Z,CMS-30|${home}/sentry-wake-in`]);
    expect(r.deletes).toEqual(['snoozes|ticket=eq.COD-1&kind=eq.sentry']);
  });

  it('leaves the rows and still stamps when the Sentry read fails', () => {
    const r = run({ triage, fetchFails: true });
    expect(r.deletes).toEqual([]);
    expect(r.notes.join('\n')).toContain('the Sentry read failed');
    expect(Number(r.stamped)).toBeGreaterThanOrEqual(nowSecs() - 5);
  });

  it('skips a ticket Linear did not answer for', () => {
    const r = run({ tickets: {}, triage });
    expect(r.fetches).toEqual([]);
    expect(r.deletes).toEqual([]);
    expect(r.notes.join('\n')).toContain('COD-1 was not read');
  });
});

// Accept on a cancel, merge or re-parent refinement proposal: checked, acked, commented, then written
describe('desk.sh refine_pass', () => {
  const fn = (name: string) =>
    `${DESK}\n${SCRIPT}`.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;

  const FINDING = 'f:COD-9/cancel';
  const ENCODED = 'f%3ACOD-9%2Fcancel';
  // The accept row the command owns: its finding and the command's own time
  const ACCEPT = expect.stringMatching(
    new RegExp(
      `^finding_id=eq\\.${ENCODED}&at=eq\\.\\d{4}-\\d\\d-\\d\\dT[^&]+%2B00%3A00$`
    )
  );
  const issue = (
    labels: string[] = ['Bug'],
    over: Record<string, unknown> = {}
  ) => ({
    id: 'uuid-9',
    identifier: 'COD-9',
    team: { key: 'COD' },
    state: { type: 'backlog' },
    labels: { nodes: labels.map((name) => ({ name })) },
    parent: null,
    ...over
  });
  const states = [
    { id: 's-dup', name: 'Duplicate', type: 'canceled', position: 1 },
    { id: 's-canc', name: 'Canceled', type: 'canceled', position: 2 },
    { id: 's-todo', name: 'Todo', type: 'unstarted', position: 0 }
  ];
  const answer = (i: unknown, st = states) => ({
    data: { issue: i, teams: { nodes: [{ states: { nodes: st } }] } }
  });
  const target = (type = 'started', team = 'COD') => ({
    data: {
      issue: {
        id: 'uuid-7',
        identifier: 'COD-7',
        team: { key: team },
        state: { type }
      }
    }
  });
  const after = (type: string) => ({
    data: { issue: { id: 'uuid-9', identifier: 'COD-9', state: { type } } }
  });

  type Opts = {
    action?: 'cancel' | 'merge' | 're-parent' | 'rewrite' | 'split';
    args?: Record<string, unknown>;
    ageSecs?: number;
    read?: unknown;
    target?: unknown;
    after?: unknown;
    fail?: Array<'comment' | 'update' | 'dup'>;
    resetEmpty?: boolean;
  };
  const run = (opts: Opts = {}) => {
    const action = opts.action ?? 'cancel';
    writeFileSync(
      join(home, 'rows.json'),
      JSON.stringify([
        {
          id: 5,
          at: new Date(Date.now() - (opts.ageSecs ?? 60) * 1000)
            .toISOString()
            .replace('Z', '+00:00'),
          kind: 'refine-accept',
          args: opts.args ?? {
            finding: FINDING,
            ticket: 'COD-9',
            action,
            target: ['cancel', 'rewrite', 'split'].includes(action)
              ? ''
              : 'COD-7',
            summary: 'Superseded by the new flow.',
            evidence: ['PR #12 landed it', 'COD-3 covers the rest']
          },
          actor: 'mac'
        }
      ])
    );
    writeFileSync(
      join(home, 'read.json'),
      JSON.stringify(opts.read ?? answer(issue()))
    );
    writeFileSync(
      join(home, 'issue-COD-7.json'),
      JSON.stringify(opts.target ?? target())
    );
    writeFileSync(
      join(home, 'issue-COD-9.json'),
      JSON.stringify(opts.after ?? after('backlog'))
    );
    for (const f of [
      'fail-comment',
      'fail-update',
      'fail-dup',
      'reset-empty'
    ]) {
      rmSync(join(home, f), { force: true });
    }
    if (opts.resetEmpty) writeFileSync(join(home, 'reset-empty'), '');
    for (const f of opts.fail ?? []) writeFileSync(join(home, `fail-${f}`), '');
    for (const f of ['calls', 'patches', 'upserts', 'notes', 'records']) {
      rmSync(join(home, f), { force: true });
    }
    const script = [
      `HOME_DIR="${home}"; DESK_STALE_SECS=7200`,
      'REFINE_READ=REFINEREAD; REFINE_ISSUE=REFINEISSUE; REFINE_PARENT=REPARENT; REFINE_DUPLICATE=DUP',
      'CLOSE_COMMENT=COMMENT; CLOSE_PARENT=CANCEL',
      'telemetry_on() { return 0; }',
      'telemetry_host() { print nuc; }',
      `supabase_select() { print -r -- "$2" > "${home}/query"; cat "${home}/rows.json"; }`,
      'supabase_patch() {',
      '  local id="${2#id=eq.}"; id="${id%%&*}"',
      `  print -r -- "$1|$2|$3" >> "${home}/patches"`,
      `  if [[ -e "${home}/reset-empty" && "$3" == *'"pending"'* ]]; then print -r -- '[]'; return 0; fi`,
      '  print -r -- "[{\\"id\\":\\"$id\\"}]"',
      '}',
      `supabase_upsert() { print -r -- "$1|$2|$3|$4" >> "${home}/upserts"; }`,
      `note() { print -r -- "$*" >> "${home}/notes"; }`,
      `record() { print -r -- "$*" >> "${home}/records"; }`,
      'linear() {',
      '  case "$1" in',
      `    REFINEREAD) print -r -- "read $2" >> "${home}/calls"; cat "${home}/read.json" ;;`,
      `    REFINEISSUE) print -r -- "read $2" >> "${home}/calls"; cat "${home}/issue-$(jq -r .id <<<"$2").json" ;;`,
      `    COMMENT) print -r -- "comment $2" >> "${home}/calls"; [[ -e "${home}/fail-comment" ]] && print '{}' || print -r -- '{"data":{"commentCreate":{"success":true}}}' ;;`,
      `    CANCEL) print -r -- "state $2" >> "${home}/calls"; [[ -e "${home}/fail-update" ]] && print '{}' || print -r -- '{"data":{"issueUpdate":{"success":true}}}' ;;`,
      `    REPARENT) print -r -- "parent $2" >> "${home}/calls"; [[ -e "${home}/fail-update" ]] && print '{}' || print -r -- '{"data":{"issueUpdate":{"success":true}}}' ;;`,
      `    DUP) print -r -- "duplicate $2" >> "${home}/calls"; [[ -e "${home}/fail-dup" ]] && print '{}' || print -r -- '{"data":{"issueRelationCreate":{"success":true}}}' ;;`,
      '  esac',
      '}',
      fn('refine_read'),
      fn('refine_pass'),
      'refine_pass'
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
        vars: JSON.parse(l.slice(at + 1)) as Record<string, string>
      };
    });
    return {
      stderr: result.stderr,
      calls,
      writes: calls.filter((c) => c.kind !== 'read'),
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
      records: lines('records'),
      query: existsSync(join(home, 'query'))
        ? readFileSync(join(home, 'query'), 'utf8')
        : ''
    };
  };

  const comment = (action: string, what: string) => ({
    kind: 'comment',
    vars: {
      id: 'uuid-9',
      body: `**Agent: accepted on the desk** ${action} (mac)\n\n${what} Superseded by the new flow.\n\nEvidence:\n- PR #12 landed it\n- COD-3 covers the rest`
    }
  });

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'refine-pass-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it("is found in run.sh and reads this host's pending refine-accept commands", () => {
    expect(fn('refine_pass')).toContain('refine_pass()');
    const r = run();
    expect(r.query).toContain('host=eq.nuc&status=eq.pending');
    expect(r.query).toContain('kind=eq.refine-accept');
  });

  it('cancel: acks, comments, sets the Canceled state, marks the accept applied, with an activity row', () => {
    const r = run();
    expect(r.patches[0].query).toBe('id=eq.5&status=eq.pending');
    expect(r.patches[0].body).toMatchObject({ status: 'applied', note: null });
    expect(r.writes).toEqual([
      comment('cancel', 'Cancelled.'),
      { kind: 'state', vars: { id: 'uuid-9', state: 's-canc' } }
    ]);
    expect(r.patches).toHaveLength(2);
    expect(r.patches[1]).toEqual({
      table: 'refinement_accepts',
      query: ACCEPT,
      body: { state: 'applied', note: null }
    });
    expect(r.upserts).toEqual([
      expect.objectContaining({
        event_id: 'desk:5',
        ticket: 'COD-9',
        actor: 'human',
        change: "cancelled COD-9 from the desk's refinement (mac)"
      })
    ]);
  });

  it('merge: relates the duplicate and leaves the state when Linear moved it', () => {
    const r = run({ action: 'merge', after: after('canceled') });
    expect(r.writes).toEqual([
      comment('merge', 'Marked as a duplicate of COD-7.'),
      { kind: 'duplicate', vars: { id: 'uuid-9', target: 'uuid-7' } }
    ]);
    expect(r.patches[1].body).toEqual({ state: 'applied', note: null });
    expect(r.upserts[0]['change']).toBe(
      "marked COD-9 a duplicate of COD-7 from the desk's refinement (mac)"
    );
  });

  it('merge: sets the Duplicate state when Linear left the ticket open', () => {
    const r = run({ action: 'merge' });
    expect(r.writes).toEqual([
      comment('merge', 'Marked as a duplicate of COD-7.'),
      { kind: 'duplicate', vars: { id: 'uuid-9', target: 'uuid-7' } },
      { kind: 'state', vars: { id: 'uuid-9', state: 's-dup' } }
    ]);
    expect(r.patches[1].body).toEqual({ state: 'applied', note: null });
  });

  it('merge: skips a duplicate relation an earlier accept already made', () => {
    const r = run({
      action: 'merge',
      read: answer(
        issue(['Bug'], {
          relations: {
            nodes: [
              { type: 'duplicate', relatedIssue: { identifier: 'COD-7' } }
            ]
          }
        })
      )
    });
    expect(r.writes).toEqual([
      comment('merge', 'Marked as a duplicate of COD-7.'),
      { kind: 'state', vars: { id: 'uuid-9', state: 's-dup' } }
    ]);
    expect(r.patches[1].body).toEqual({ state: 'applied', note: null });
  });

  it('merge: falls back to Canceled when the team has no Duplicate state', () => {
    const r = run({
      action: 'merge',
      read: answer(issue(), [states[1], states[2]])
    });
    expect(r.writes[2]).toEqual({
      kind: 'state',
      vars: { id: 'uuid-9', state: 's-canc' }
    });
  });

  it('re-parent: sets the target as the parent', () => {
    const r = run({ action: 're-parent' });
    expect(r.writes).toEqual([
      comment('re-parent', 'Moved under COD-7.'),
      { kind: 'parent', vars: { id: 'uuid-9', parent: 'uuid-7' } }
    ]);
    expect(r.patches[1].body).toEqual({ state: 'applied', note: null });
    expect(r.upserts[0]['change']).toBe(
      "moved COD-9 under COD-7 from the desk's refinement (mac)"
    );
  });

  it.each(['rewrite', 'split'] as const)(
    '%s: moves the accept to drafting with the proposal, no comment and no Linear write',
    (action) => {
      const r = run({ action });
      // Only the ticket is read: a rewrite or split has no target
      expect(r.calls).toEqual([{ kind: 'read', vars: { id: 'COD-9' } }]);
      expect(r.writes).toEqual([]);
      expect(r.patches).toHaveLength(2);
      expect(r.patches[0].body).toMatchObject({
        status: 'applied',
        note: null
      });
      expect(r.patches[1]).toEqual({
        table: 'refinement_accepts',
        query: ACCEPT,
        body: {
          state: 'drafting',
          note: null,
          draft: {
            ticket: 'COD-9',
            action,
            summary: 'Superseded by the new flow.',
            evidence: ['PR #12 landed it', 'COD-3 covers the rest']
          },
          drafted_at: null,
          correction: null
        }
      });
      expect(r.upserts).toEqual([
        expect.objectContaining({
          event_id: 'desk:5',
          ticket: 'COD-9',
          actor: 'human',
          change: `queued a draft of the ${action} of COD-9 from the desk's refinement (mac)`
        })
      ]);
    }
  );

  it.each([
    [
      'is closed',
      { read: answer(issue(['Bug'], { state: { type: 'canceled' } })) },
      'already closed'
    ],
    [
      'carries an agent: label',
      { read: answer(issue(['Bug', 'agent:review'])) },
      'the queue holds it: agent:review'
    ],
    ['does not exist', { read: answer(null) }, 'no such ticket']
  ])('rewrite: refuses a ticket that %s, nothing drafted', (_n, opts, why) => {
    const r = run({ action: 'rewrite', ...(opts as Opts) });
    expect(r.writes).toEqual([]);
    expect(r.patches[0].body).toMatchObject({ status: 'refused', note: why });
    expect(r.patches[1]).toEqual({
      table: 'refinement_accepts',
      query: ACCEPT,
      body: { state: 'refused', note: why }
    });
    expect(r.upserts[0]['change']).toBe(
      `refine-accept refused from the desk (mac): ${why}`
    );
  });

  it('split: leaves the command pending when Linear gives no answer', () => {
    const r = run({ action: 'split', read: {} });
    expect(r.patches).toEqual([]);
    expect(r.writes).toEqual([]);
  });

  it.each([
    ['is expired', { ageSecs: 3 * 3600 }, 'expired'],
    [
      'is closed',
      { read: answer(issue(['Bug'], { state: { type: 'canceled' } })) },
      'already closed'
    ],
    [
      'carries an agent: label',
      { read: answer(issue(['Bug', 'agent:ready'])) },
      'the queue holds it: agent:ready'
    ],
    ['does not exist', { read: answer(null) }, 'no such ticket'],
    [
      'has a closed target',
      { action: 'merge', target: target('completed') } as Opts,
      'COD-7 is closed'
    ],
    [
      'has a target in another team',
      { action: 're-parent', target: target('started', 'OPS') } as Opts,
      'COD-7 is not a Codeware ticket'
    ],
    [
      'is already under the target',
      {
        action: 're-parent',
        read: answer(issue(['Bug'], { parent: { identifier: 'COD-7' } }))
      } as Opts,
      'already under COD-7'
    ]
  ])('refuses before the ack when the ticket %s', (_name, opts, why) => {
    const r = run(opts as Opts);
    expect(r.writes).toEqual([]);
    expect(r.patches).toHaveLength(2);
    expect(r.patches[0].body).toMatchObject({ status: 'refused', note: why });
    expect(r.patches[1]).toEqual({
      table: 'refinement_accepts',
      query: ACCEPT,
      body: { state: 'refused', note: why }
    });
    expect(r.upserts[0]['change']).toBe(
      `refine-accept refused from the desk (mac): ${why}`
    );
  });

  it('refuses a target that is the ticket itself, without reading Linear', () => {
    const r = run({
      args: {
        finding: FINDING,
        ticket: 'COD-9',
        action: 'merge',
        target: 'COD-9'
      }
    });
    expect(r.calls).toEqual([]);
    expect(r.patches[1].body).toEqual({
      state: 'refused',
      note: 'the target is the ticket itself'
    });
  });

  it('leaves the command pending when Linear gives no answer', () => {
    const r = run({ read: {} });
    expect(r.writes).toEqual([]);
    expect(r.patches).toEqual([]);
    expect(r.upserts).toEqual([]);
    expect(r.notes.join('\n')).toContain('tried again next tick');
  });

  it('a comment Linear did not take puts the command back to pending and leaves the accept row alone', () => {
    const r = run({ fail: ['comment'] });
    expect(r.writes.map((c) => c.kind)).toEqual(['comment']);
    expect(r.patches).toHaveLength(2);
    expect(r.patches[1].query).toBe('id=eq.5');
    expect(r.patches[1].body).toMatchObject({
      status: 'pending',
      applied_at: null
    });
    expect(r.patches.some((p) => p.table === 'refinement_accepts')).toBe(false);
    expect(r.upserts).toEqual([]);
  });

  it('warns when the reset to pending after a failed comment finds no row', () => {
    const r = run({ fail: ['comment'], resetEmpty: true });
    expect(r.notes.join('\n')).toContain('warn: desk command 5');
    expect(r.records).toEqual([
      'warn COD-9 refine: command 5 reads applied, nothing written'
    ]);
  });

  it.each([
    ['cancel', ['update'], ['comment', 'state']],
    ['re-parent', ['update'], ['comment', 'parent']],
    ['merge', ['dup'], ['comment', 'duplicate']]
  ] as const)(
    'a %s Linear did not take after the comment is refused',
    (action, fail, kinds) => {
      const r = run({ action, fail: [...fail] });
      expect(r.writes.map((c) => c.kind)).toEqual(kinds);
      const why = `Linear did not take the ${action}`;
      expect(r.patches[1].body).toMatchObject({ status: 'refused', note: why });
      expect(r.patches[2]).toEqual({
        table: 'refinement_accepts',
        query: ACCEPT,
        body: { state: 'refused', note: why }
      });
      expect(r.records.join('\n')).toContain(
        `COD-9 refine: ${why} after its comment`
      );
      expect(r.upserts[0]['change']).toBe(
        `refine-accept refused from the desk (mac): ${why}`
      );
    }
  );
});

// Håkan's reply to a refinement draft on the ticket: a yes applies the stored draft, a correction redrafts
describe('desk.sh draft_pass', () => {
  const fn = (name: string) =>
    `${DESK}\n${SCRIPT}`.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;
  const dir = fileURLToPath(new URL('../../../agent-queue', import.meta.url));

  const FINDING = 'f:COD-9/rewrite';
  const AT = '2026-12-22T09:00:00+00:00';
  const DRAFTED_AT = '2026-12-22T10:00:00Z';
  const AFTER = '2026-12-22T11:00:00Z';
  // The row as read: its time and finding, and no host's claim on it
  const READ = `finding_id=eq.${encodeURIComponent(FINDING)}&at=eq.${encodeURIComponent(AT)}&state=eq.drafted&note=is.null`;
  const CLAIMED = `${READ.replace('&note=is.null', '')}&note=eq.applying%20on%20nuc`;
  const AGENT = { id: 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841', app: true };
  const PERSON = { id: 'person-1', app: false };
  const REWRITE = {
    ticket: 'COD-9',
    action: 'rewrite',
    summary: 'Clearer.',
    evidence: ['PR #12'],
    description: 'The new description.\n\nDone when it works.'
  };
  const SPLIT = {
    ticket: 'COD-9',
    action: 'split',
    summary: 'Too large.',
    evidence: [],
    parts: [
      { title: 'First part', description: 'Do the first.' },
      { title: 'Second part', description: 'Do the second.' }
    ]
  };
  const drafted = (at = DRAFTED_AT) => ({
    body: '**Agent: draft** rewrite (mac)\n\nThe new description',
    createdAt: at,
    user: AGENT
  });
  const reply = (body: string, createdAt = AFTER, user: unknown = PERSON) => ({
    body,
    createdAt,
    user
  });
  const issue = (
    labels: string[] = [],
    comments: unknown[] = [drafted(), reply('yes')],
    over: Record<string, unknown> = {}
  ) => ({
    id: 'uuid-9',
    identifier: 'COD-9',
    description: 'The old description.',
    team: { id: 'team-1', key: 'COD' },
    state: { type: 'backlog' },
    labels: { nodes: labels.map((name) => ({ name })) },
    comments: { nodes: comments },
    ...over
  });
  const answer = (i: unknown) => ({ data: { issue: i } });

  type Opts = {
    action?: 'rewrite' | 'split';
    draft?: unknown;
    read?: unknown;
    row?: Record<string, unknown>;
    fail?: Array<'comment' | 'update'>;
    failPart?: number;
    claimLost?: boolean;
    telemetry?: boolean;
  };
  const run = (opts: Opts = {}) => {
    const action = opts.action ?? 'rewrite';
    writeFileSync(
      join(home, 'rows.json'),
      JSON.stringify([
        {
          finding_id: FINDING,
          at: AT,
          actor: 'mac',
          action,
          draft: opts.draft ?? (action === 'rewrite' ? REWRITE : SPLIT),
          drafted_at: DRAFTED_AT,
          ...opts.row
        }
      ])
    );
    writeFileSync(
      join(home, 'read.json'),
      JSON.stringify(opts.read ?? answer(issue()))
    );
    for (const f of ['fail-comment', 'fail-update', 'claim-lost', 'part-n']) {
      rmSync(join(home, f), { force: true });
    }
    for (const f of opts.fail ?? []) writeFileSync(join(home, `fail-${f}`), '');
    if (opts.failPart)
      writeFileSync(join(home, 'fail-part'), `${opts.failPart}`);
    else rmSync(join(home, 'fail-part'), { force: true });
    if (opts.claimLost) writeFileSync(join(home, 'claim-lost'), '');
    for (const f of ['calls', 'patches', 'upserts', 'notes', 'records']) {
      rmSync(join(home, f), { force: true });
    }
    const script = [
      `HOME_DIR="${home}"; WATCH_DIR="${dir}"; SCRATCH="${home}"`,
      'DRAFT_READ=DREAD; DRAFT_COMMENT=DCOMMENT; DRAFT_DESCRIPTION=DDESC; DRAFT_PART=DPART; CLOSE_COMMENT=COMMENT',
      `telemetry_on() { [[ ${opts.telemetry === false ? 'off' : 'on'} == on ]]; }`,
      'telemetry_host() { print nuc; }',
      `watch() { jq -L "${dir}" "$@"; }`,
      'watch_err() { :; }',
      `supabase_select() { print -r -- "$1|$2" > "${home}/query"; cat "${home}/rows.json"; }`,
      'supabase_patch() {',
      `  print -r -- "$1|$2|$3" >> "${home}/patches"`,
      `  if [[ -e "${home}/claim-lost" && "$3" == *'applying on'* ]]; then print -r -- '[]'; return 0; fi`,
      '  print -r -- \'[{"finding_id":"x"}]\'',
      '}',
      `supabase_upsert() { print -r -- "$1|$2|$3|$4" >> "${home}/upserts"; }`,
      `note() { print -r -- "$*" >> "${home}/notes"; }`,
      `record() { print -r -- "$*" >> "${home}/records"; }`,
      'linear() {',
      '  case "$1" in',
      `    DREAD) print -r -- "read $2" >> "${home}/calls"; cat "${home}/read.json" ;;`,
      `    COMMENT) print -r -- "comment $2" >> "${home}/calls"; [[ -e "${home}/fail-comment" ]] && print '{}' || print -r -- '{"data":{"commentCreate":{"success":true}}}' ;;`,
      `    DDESC) print -r -- "description $2" >> "${home}/calls"; [[ -e "${home}/fail-update" ]] && print '{}' || print -r -- '{"data":{"issueUpdate":{"success":true}}}' ;;`,
      '    DPART)',
      `      print -r -- "part $2" >> "${home}/calls"`,
      `      local n=$(( $(cat "${home}/part-n" 2>/dev/null || print 0) + 1 )); print -r -- $n > "${home}/part-n"`,
      `      if [[ -e "${home}/fail-part" && "$(cat "${home}/fail-part")" == $n ]]; then print '{}'`,
      '      else print -r -- "{\\"data\\":{\\"issueCreate\\":{\\"success\\":true,\\"issue\\":{\\"identifier\\":\\"COD-$((100 + n))\\"}}}}"; fi ;;',
      '  esac',
      '}',
      fn('refine_read'),
      fn('draft_why'),
      fn('draft_settle'),
      fn('draft_activity'),
      fn('draft_pass'),
      'draft_pass'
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
        vars: JSON.parse(l.slice(at + 1)) as Record<string, string>
      };
    });
    return {
      stderr: result.stderr,
      calls,
      writes: calls.filter((c) => c.kind !== 'read'),
      patches: lines('patches').map((l) => {
        const [table, query, ...b] = l.split('|');
        return {
          table,
          query,
          body: JSON.parse(b.join('|')) as Record<string, unknown>
        };
      }),
      upserts: lines('upserts'),
      changes: lines('upserts').map(
        (l) =>
          (
            JSON.parse(l.split('|').slice(2, -1).join('|')) as {
              change: string;
            }
          ).change
      ),
      notes: lines('notes'),
      records: lines('records'),
      query: existsSync(join(home, 'query'))
        ? readFileSync(join(home, 'query'), 'utf8')
        : ''
    };
  };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'draft-pass-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('reads only the accepts in drafted that no host holds', () => {
    const r = run();
    expect(r.query.trim()).toBe(
      'refinement_accepts|state=eq.drafted&note=is.null&order=at.asc&select=finding_id,at,actor,action,draft,drafted_at'
    );
  });

  it('does nothing without telemetry', () => {
    const r = run({ telemetry: false });
    expect(r.calls).toEqual([]);
    expect(r.patches).toEqual([]);
  });

  it('skips a row that has no draft or no draft time', () => {
    expect(run({ row: { draft: null } }).calls).toEqual([]);
    expect(run({ row: { drafted_at: null } }).calls).toEqual([]);
  });

  it('refuses a row whose draft names no ticket, without reading Linear', () => {
    const r = run({ draft: { ...REWRITE, ticket: 'x' } });
    expect(r.calls).toEqual([]);
    expect(r.patches).toEqual([
      {
        table: 'refinement_accepts',
        query: READ,
        body: { state: 'refused', note: 'bad draft' }
      }
    ]);
  });

  it('rewrite, yes: claims the row, comments with the old description, replaces it, marks it applied', () => {
    const r = run();
    expect(r.writes).toEqual([
      {
        kind: 'comment',
        vars: {
          id: 'uuid-9',
          body: '**Agent: draft applied** rewrite (mac)\n\nThe description is now the draft above.\n\n>>> The old description\n\n```\nThe old description.\n```\n\n>>>'
        }
      },
      {
        kind: 'description',
        vars: { id: 'uuid-9', description: REWRITE.description }
      }
    ]);
    expect(r.patches).toEqual([
      {
        table: 'refinement_accepts',
        query: READ,
        body: {
          note: 'applying on nuc',
          claimed_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:]{8}Z$/)
        }
      },
      {
        table: 'refinement_accepts',
        query: CLAIMED,
        body: { state: 'applied', note: null, claimed_at: null }
      }
    ]);
    expect(r.changes).toEqual([
      "rewrote COD-9's description from its approved draft"
    ]);
    expect(r.upserts[0]).toMatch(/^activity\|event_id\|\{"event_id":"draft:/);
  });

  it('rewrite, yes: fences an old description one backtick longer than any run in it', () => {
    const old =
      'Intro\n\n>>> Agent notes\n\nplan\n\n>>>\n\n```ts\ncode\n```\n\nEnd';
    const r = run({ read: answer(issue([], undefined, { description: old })) });
    expect(r.writes[0].vars['body']).toBe(
      `**Agent: draft applied** rewrite (mac)\n\nThe description is now the draft above.\n\n>>> The old description\n\n\`\`\`\`\n${old}\n\`\`\`\`\n\n>>>`
    );
    const longer = run({
      read: answer(issue([], undefined, { description: 'a ````` b' }))
    });
    expect(longer.writes[0].vars['body']).toContain(
      '\n``````\na ````` b\n``````\n'
    );
  });

  it('rewrite, yes: notes a ticket without a description', () => {
    const r = run({
      read: answer(issue([], undefined, { description: null }))
    });
    expect(r.writes[0].vars['body']).toBe(
      '**Agent: draft applied** rewrite (mac)\n\nThe description is now the draft above. The ticket had no description.'
    );
    expect(r.writes[1].kind).toBe('description');
  });

  it.each(['Yes', ' ok ', 'go!', '👍'])('applies on a reply of %j', (body) => {
    const r = run({ read: answer(issue([], [drafted(), reply(body)])) });
    expect(r.writes.map((c) => c.kind)).toEqual(['comment', 'description']);
  });

  it('rewrite, yes: applies the draft stored on the row, not the comment text', () => {
    const r = run({
      read: answer(
        issue(
          [],
          [
            {
              ...drafted(),
              body: '**Agent: draft** rewrite (mac)\n\nOTHER TEXT'
            },
            reply('yes')
          ]
        )
      )
    });
    expect(r.writes[1].vars['description']).toBe(REWRITE.description);
  });

  it('rewrite: a comment Linear did not take frees the row and writes no description', () => {
    const r = run({ fail: ['comment'] });
    expect(r.writes.map((c) => c.kind)).toEqual(['comment']);
    expect(r.patches).toHaveLength(2);
    expect(r.patches[1]).toEqual({
      table: 'refinement_accepts',
      query: CLAIMED,
      body: { note: null, claimed_at: null }
    });
    expect(r.notes.join('\n')).toContain(
      'the comment on COD-9 failed, tried again next tick'
    );
  });

  it('rewrite: a description Linear did not take refuses the row and corrects its comment', () => {
    const r = run({ fail: ['update'] });
    expect(r.writes.map((c) => c.kind)).toEqual([
      'comment',
      'description',
      'comment'
    ]);
    expect(JSON.stringify(r.writes[2])).toContain(
      'the description is unchanged, and the comment above is wrong'
    );
    expect(r.patches[1]).toEqual({
      table: 'refinement_accepts',
      query: CLAIMED,
      body: {
        state: 'refused',
        note: 'Linear did not take the rewrite',
        claimed_at: null
      }
    });
    expect(r.records.join('\n')).toContain(
      'warn COD-9 refine draft: Linear did not take the rewrite after its comment'
    );
    expect(r.changes).toEqual([
      'refinement draft of COD-9 refused: Linear did not take the rewrite'
    ]);
  });

  it('split, yes: creates the parts under the ticket in order, then comments, and names them', () => {
    const r = run({ action: 'split' });
    expect(r.writes).toEqual([
      {
        kind: 'part',
        vars: {
          team: 'team-1',
          parent: 'uuid-9',
          title: 'First part',
          description:
            "Do the first.\n\n_Split from COD-9 on the desk's refinement._"
        }
      },
      {
        kind: 'part',
        vars: {
          team: 'team-1',
          parent: 'uuid-9',
          title: 'Second part',
          description:
            "Do the second.\n\n_Split from COD-9 on the desk's refinement._"
        }
      },
      {
        kind: 'comment',
        vars: {
          id: 'uuid-9',
          body: '**Agent: draft applied** split (mac)\n\nCreated COD-101, COD-102 under this ticket, in order.'
        }
      }
    ]);
    expect(r.patches[1]).toEqual({
      table: 'refinement_accepts',
      query: CLAIMED,
      body: {
        state: 'applied',
        note: 'created COD-101, COD-102',
        claimed_at: null
      }
    });
    expect(r.changes).toEqual([
      'split COD-9 from its approved draft: created COD-101, COD-102'
    ]);
  });

  it('split: a comment Linear did not take keeps it applied and says so on the card', () => {
    const r = run({ action: 'split', fail: ['comment'] });
    expect(r.writes.map((c) => c.kind)).toEqual(['part', 'part', 'comment']);
    expect(r.patches[1]?.body).toEqual({
      state: 'applied',
      note: 'created COD-101, COD-102; the comment on COD-9 failed',
      claimed_at: null
    });
  });

  it('split: a part Linear did not take stops it, refuses with the first part named, never retries', () => {
    const r = run({ action: 'split', failPart: 2 });
    // Two creates, the second failing, then the comment; no third create and no retry
    expect(r.writes.map((c) => c.kind)).toEqual(['part', 'part', 'comment']);
    expect(r.writes[2].vars['body']).toBe(
      '**Agent: draft applied** split (mac)\n\nLinear stopped after 1 of 2 parts: created COD-101. The rest were not created.'
    );
    expect(r.patches[1]).toEqual({
      table: 'refinement_accepts',
      query: CLAIMED,
      body: {
        state: 'refused',
        note: 'Linear stopped after 1 of 2 parts: created COD-101',
        claimed_at: null
      }
    });
    expect(r.records.join('\n')).toContain(
      'warn COD-9 refine draft: Linear stopped after 1 of 2 parts: created COD-101'
    );
    expect(r.changes).toEqual([
      'refinement draft of COD-9 refused: Linear stopped after 1 of 2 parts: created COD-101'
    ]);
  });

  it('split: a first part Linear did not take creates nothing, and its note leaves Accept open', () => {
    const r = run({ action: 'split', failPart: 1 });
    expect(r.writes.map((c) => c.kind)).toEqual(['part', 'comment']);
    expect(r.writes[1].vars['body']).toBe(
      '**Agent: draft applied** split (mac)\n\nLinear refused the first part. Nothing was created.'
    );
    expect(r.patches[1].body).toEqual({
      state: 'refused',
      note: 'Linear refused the first part',
      claimed_at: null
    });
  });

  it('a correction sends the row back to drafting with the text, and writes nothing', () => {
    const r = run({
      read: answer(
        issue([], [drafted(), reply('  Shorter, and keep the heading.\n')])
      )
    });
    expect(r.writes).toEqual([]);
    expect(r.patches).toEqual([
      {
        table: 'refinement_accepts',
        query: READ,
        body: {
          state: 'drafting',
          correction: 'Shorter, and keep the heading.',
          note: null
        }
      }
    ]);
    expect(r.changes).toEqual([
      'corrected the rewrite draft of COD-9, drafted again'
    ]);
  });

  it('waits for a reply: nothing is patched or written', () => {
    const r = run({ read: answer(issue([], [drafted()])) });
    expect(r.writes).toEqual([]);
    expect(r.patches).toEqual([]);
    expect(r.upserts).toEqual([]);
  });

  it('waits when the only reply is older than the draft or by another app', () => {
    const r = run({
      read: answer(
        issue(
          [],
          [
            reply('yes', '2026-12-22T09:30:00Z'),
            drafted(),
            reply('yes', AFTER, { id: 'other', app: true })
          ]
        )
      )
    });
    expect(r.writes).toEqual([]);
    expect(r.patches).toEqual([]);
  });

  it.each([
    [
      'is closed',
      answer(issue([], undefined, { state: { type: 'completed' } })),
      'already closed'
    ],
    [
      'is held by the queue',
      answer(issue(['agent:ready'])),
      'the queue holds it: agent:ready'
    ],
    ['is gone', answer(null), 'no such ticket'],
    [
      'is in another team',
      answer(issue([], undefined, { team: { id: 't', key: 'OPS' } })),
      'not a Codeware ticket'
    ]
  ])(
    'refuses the row when the ticket %s, whatever the reply',
    (_n, read, why) => {
      const r = run({ read });
      expect(r.writes).toEqual([]);
      expect(r.patches).toEqual([
        {
          table: 'refinement_accepts',
          query: READ,
          body: { state: 'refused', note: why }
        }
      ]);
      expect(r.changes).toEqual([`refinement draft of COD-9 refused: ${why}`]);
    }
  );

  it('tries again next tick when Linear gives no answer', () => {
    const r = run({ read: {} });
    expect(r.writes).toEqual([]);
    expect(r.patches).toEqual([]);
    expect(r.notes.join('\n')).toContain(
      'COD-9 was not read, tried again next tick'
    );
  });

  it('writes nothing when another tick claimed the row first', () => {
    const r = run({ claimLost: true });
    expect(r.writes).toEqual([]);
    expect(r.patches).toHaveLength(1);
    expect(r.notes.join('\n')).toContain('taken by another tick');
  });

  describe('where it runs', () => {
    const code = SCRIPT;
    it('runs once per tick, right after refine_pass and before chat_pass', () => {
      expect(code.match(/^ {2}draft_pass$/gm)).toHaveLength(1);
      expect(code).toMatch(/^ {2}refine_pass\n {2}draft_pass\n {2}chat_pass$/m);
    });

    it('takes a drafting accept on an idle tick after the review request and before triage', () => {
      expect(code).toMatch(
        /review-requested" \]\]; then review_run; exit 0; fi\n[^\n]*\n {2}if draft_row="\$\(draft_next\)"; then draft_run "\$draft_row"; exit 0; fi\n[^\n]*\n {2}triage_take_requests/
      );
    });
  });
});

// A refinement draft run: the claude session writes a draft file, the queue checks and posts it
describe('run.sh draft_run', () => {
  const fn = (name: string) =>
    `${DAILY}\n${DESK}\n${SCRIPT}`.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;
  const dir = fileURLToPath(new URL('../../../agent-queue', import.meta.url));

  const FINDING = 'f:COD-9/rewrite';
  const AT = '2026-12-22T09:00:00+00:00';
  const CLAIM = `finding_id=eq.${encodeURIComponent(FINDING)}&at=eq.${encodeURIComponent(AT)}&state=eq.drafting`;
  const ROW = {
    finding_id: FINDING,
    at: AT,
    actor: 'mac',
    action: 'rewrite',
    draft: {
      ticket: 'COD-9',
      action: 'rewrite',
      summary: 'Clearer.',
      evidence: ['PR #12']
    },
    correction: null
  };
  const FILE = {
    ticket: 'COD-9',
    action: 'rewrite',
    description: 'The new description.'
  };
  const issue = (over: Record<string, unknown> = {}) => ({
    data: {
      issue: {
        id: 'uuid-9',
        identifier: 'COD-9',
        description: 'old',
        team: { id: 'team-1', key: 'COD' },
        state: { type: 'backlog' },
        labels: { nodes: [] },
        comments: { nodes: [] },
        ...over
      }
    }
  });

  type Opts = {
    row?: Record<string, unknown>;
    file?: unknown;
    result?: string;
    read?: unknown;
    claimLost?: boolean;
    commentFail?: boolean;
    cap?: boolean;
  };
  const run = (opts: Opts = {}) => {
    const t = (name: string) => join(home, `t-${name}`);
    mkdirSync(join(home, 'logs'), { recursive: true });
    writeFileSync(join(home, 'file.json'), JSON.stringify(opts.file ?? FILE));
    writeFileSync(
      join(home, 'read.json'),
      JSON.stringify(opts.read ?? issue())
    );
    const result = JSON.stringify(
      opts.cap
        ? {
            is_error: true,
            subtype: 'error_max_budget_usd',
            total_cost_usd: 2,
            num_turns: 30
          }
        : {
            result: opts.result ?? 'Done.\nDRAFTED COD-9',
            total_cost_usd: 0.5,
            num_turns: 6
          }
    );
    const script = [
      `source "${join(dir, 'lib.sh')}"`,
      `HOME_DIR="${home}"; REPO="${home}"; LOGS="${home}/logs"; MEMORY_DIR=""`,
      `REFINE_DRAFT_BUDGET_USD=2; L=linear; claude_env=(runenv); LINEAR_MCP_ARGS=(); WATCH_DIR="${dir}"`,
      'DRAFT_READ=DREAD; DRAFT_COMMENT=DCOMMENT',
      'runenv() { shift; "$@"; }',
      'linear_ok() { return 0; }',
      'telemetry_on() { return 0; }',
      'to_main() { :; }',
      'gh_identity_or_note() { :; }',
      'telemetry_host() { print nuc; }',
      'watch_err() { :; }',
      `watch() { jq -L "${dir}" "$@"; }`,
      `note() { print -r -- "$*" >> "${t('note')}"; }`,
      `record() { print -r -- "$*" >> "${t('record')}"; }`,
      `notice() { print -r -- "$1|$2|$3" >> "${t('notice')}"; }`,
      `supabase_patch() { print -r -- "$1|$2|$3" >> "${t('patch')}"; ${
        opts.claimLost
          ? `if [[ "$3" == *'drafting on'* ]]; then print -r -- '[]'; return 0; fi; `
          : ''
      }print -r -- '[{"finding_id":"x"}]'; }`,
      `supabase_upsert() { print -r -- "$3" >> "${t('upsert')}"; }`,
      `claude() { print -r -- "$*" >> "${t('claude')}"; cp "${home}/file.json" "$HOME_DIR/draft-out/draft-out.json"; print -r -- '${result}'; ${opts.cap ? 'return 1' : 'return 0'}; }`,
      `linear() {
        case "$1" in
          DREAD) print -r -- "read $2" >> "${t('call')}"; cat "${home}/read.json" ;;
          DCOMMENT) print -r -- "comment $2" >> "${t('call')}"; ${
            opts.commentFail
              ? "print -r -- '{}'"
              : `print -r -- '{"data":{"commentCreate":{"success":true,"comment":{"createdAt":"2026-12-22T10:05:00.000Z"}}}}'`
          } ;;
        esac
      }`,
      fn('run_outcome'),
      fn('refine_read'),
      fn('draft_why'),
      fn('draft_settle'),
      fn('draft_refuse'),
      fn('draft_activity'),
      fn('draft_run'),
      'usage_hold() { return 1; }',
      `draft_run '${JSON.stringify({ ...ROW, ...opts.row }).replace(/'/g, "'\\''")}'`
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
      patches: lines('patch').map((l) => {
        const [table, query, ...b] = l.split('|');
        return {
          table,
          query,
          body: JSON.parse(b.join('|')) as Record<string, unknown>
        };
      }),
      calls: lines('call').map((l) => {
        const at = l.indexOf(' ');
        return {
          kind: l.slice(0, at),
          vars: JSON.parse(l.slice(at + 1)) as Record<string, string>
        };
      }),
      claudes: lines('claude'),
      notes: lines('note'),
      records: lines('record'),
      notices: lines('notice'),
      upserts: lines('upsert')
    };
  };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'draft-run-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const CLAIMED = `${CLAIM}&note=eq.drafting%20on%20nuc`;

  it('claims the row, runs /refine-draft with the proposal, posts the draft and stores it as drafted', () => {
    const r = run({
      row: {
        correction: 'Shorter.',
        draft: { ...ROW.draft, evidence: ['PR #12', 'COD-3'] }
      }
    });
    expect(r.stderr).toBe('');
    expect(r.patches[0]).toEqual({
      table: 'refinement_accepts',
      query: `${CLAIM}&note=is.null`,
      body: {
        note: 'drafting on nuc',
        claimed_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:]{8}Z$/)
      }
    });
    expect(r.claudes).toHaveLength(1);
    expect(r.claudes[0]).toContain(
      `/refine-draft in=${home}/draft-in.json out=${home}/draft-out/draft-out.json`
    );
    expect(
      JSON.parse(readFileSync(join(home, 'draft-in.json'), 'utf8'))
    ).toEqual({
      ticket: 'COD-9',
      action: 'rewrite',
      summary: 'Clearer.',
      evidence: ['PR #12', 'COD-3'],
      correction: 'Shorter.'
    });
    expect(r.calls.map((c) => c.kind)).toEqual(['read', 'read', 'comment']);
    const body = r.calls[2].vars['body'];
    expect(body).toMatch(
      /^\*\*Agent: draft\*\* rewrite \(mac\)\n\nClearer\.\n\n/
    );
    expect(body).toContain('>>> Draft\n\nThe new description.\n\n>>>');
    expect(body).toContain('Evidence:\n- PR #12\n- COD-3');
    expect(body).toMatch(/Reply yes to apply it, or correct me\.$/);
    expect(r.patches).toHaveLength(2);
    expect(r.patches[1]).toEqual({
      table: 'refinement_accepts',
      query: CLAIMED,
      body: {
        state: 'drafted',
        draft: {
          ticket: 'COD-9',
          action: 'rewrite',
          summary: 'Clearer.',
          evidence: ['PR #12', 'COD-3'],
          description: 'The new description.'
        },
        drafted_at: '2026-12-22T10:05:00.000Z',
        note: null,
        correction: null,
        claimed_at: null
      }
    });
    expect(r.notices).toEqual([
      'action|refine|COD-9: refinement draft posted, reply yes on the ticket to apply it'
    ]);
  });

  it('posts a split as numbered parts', () => {
    const r = run({
      row: {
        action: 'split',
        draft: { ...ROW.draft, action: 'split', evidence: [] }
      },
      file: {
        ticket: 'COD-9',
        action: 'split',
        parts: [
          { title: 'One', description: 'a' },
          { title: 'Two', description: 'b' }
        ]
      }
    });
    expect(r.calls[2].vars['body']).toContain(
      'The sub-issues, in order:\n\n### 1. One\n\na\n\n### 2. Two\n\nb'
    );
    expect(r.patches[1].body).toMatchObject({ state: 'drafted' });
  });

  it('does nothing when another host holds the row', () => {
    const r = run({ claimLost: true });
    expect(r.claudes).toEqual([]);
    expect(r.calls).toEqual([]);
    expect(r.patches).toHaveLength(1);
  });

  it.each([
    ['closed', issue({ state: { type: 'canceled' } }), 'already closed'],
    [
      'held by the queue',
      issue({ labels: { nodes: [{ name: 'agent:plan' }] } }),
      'the queue holds it: agent:plan'
    ]
  ])('refuses a ticket that is %s before launching claude', (_n, read, why) => {
    const r = run({ read });
    expect(r.claudes).toEqual([]);
    expect(r.patches[1]).toEqual({
      table: 'refinement_accepts',
      query: CLAIMED,
      body: { state: 'refused', note: why, claimed_at: null }
    });
  });

  it('refuses with the failed line as its reason', () => {
    const r = run({ result: 'Looked.\nfailed: the ticket is a placeholder' });
    expect(r.calls.map((c) => c.kind)).toEqual(['read']);
    expect(r.patches[1].body).toEqual({
      state: 'refused',
      note: 'the ticket is a placeholder',
      claimed_at: null
    });
  });

  it('refuses a run that gives no verdict', () => {
    const r = run({ result: 'All good, I think.' });
    expect(r.patches[1].body).toEqual({
      state: 'refused',
      note: 'the draft run gave no verdict',
      claimed_at: null
    });
  });

  it('refuses a run that hit its budget', () => {
    const r = run({ cap: true });
    expect(r.patches[1].body).toEqual({
      state: 'refused',
      note: 'the draft run hit its budget',
      claimed_at: null
    });
  });

  it.each([
    [
      'names another ticket',
      { ...FILE, ticket: 'COD-2' },
      'the draft names another ticket'
    ],
    [
      'is for another action',
      { ...FILE, action: 'split' },
      'the draft is for another action'
    ],
    [
      'carries the plan heading',
      { ...FILE, description: 'x\n\n## Plan\n\n- a' },
      'bad draft description'
    ]
  ])('refuses a draft file that %s, posting nothing', (_n, file, why) => {
    const r = run({ file });
    expect(r.calls.map((c) => c.kind)).toEqual(['read']);
    expect(r.patches[1].body).toEqual({
      state: 'refused',
      note: why,
      claimed_at: null
    });
  });

  it('refuses when the draft comment did not post', () => {
    const r = run({ commentFail: true });
    expect(r.calls.map((c) => c.kind)).toEqual(['read', 'read', 'comment']);
    expect(r.patches[1].body).toEqual({
      state: 'refused',
      note: 'the draft comment failed',
      claimed_at: null
    });
  });

  it('draft_next takes the oldest drafting accept that has a draft', () => {
    const run2 = (rows: unknown) =>
      spawnSync(
        'zsh',
        [
          '-c',
          [
            'telemetry_on() { return 0; }',
            `supabase_select_checked() { print -r -- "$1|$2" > "${home}/q"; print -r -- '${JSON.stringify(rows)}'; }`,
            fn('draft_next'),
            'draft_next'
          ].join('\n')
        ],
        { encoding: 'utf8' }
      );
    const ok = run2([ROW]);
    expect(ok.status).toBe(0);
    expect(JSON.parse(ok.stdout)).toMatchObject({ finding_id: FINDING });
    expect(readFileSync(join(home, 'q'), 'utf8')).toContain(
      'refinement_accepts|state=eq.drafting&note=is.null&order=at.asc&limit=1'
    );
    expect(run2([]).status).not.toBe(0);
    // A row with no draft object is still taken, so it never blocks the rows after it
    const bad = run2([{ ...ROW, draft: null }]);
    expect(bad.status).toBe(0);
    expect(JSON.parse(bad.stdout)).toMatchObject({ finding_id: FINDING });
  });

  it.each([null, 'text', ['COD-9']])(
    'refuses a row whose draft is %j as a bad draft, without launching claude',
    (draft) => {
      const r = run({ row: { draft } });
      expect(r.claudes).toEqual([]);
      expect(r.calls).toEqual([]);
      expect(r.patches[1]).toEqual({
        table: 'refinement_accepts',
        query: CLAIMED,
        body: { state: 'refused', note: 'bad draft', claimed_at: null }
      });
    }
  );
});

// File on a ticket draft in the desk chat: the draft is read, the command acked, then the ticket made
describe('desk.sh chat_pass', () => {
  const fn = (name: string) =>
    `${DESK}\n${SCRIPT}`.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;

  const THREAD = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b';
  const draft = (over: Record<string, unknown> = {}) => [
    {
      id: 11,
      thread: THREAD,
      body: { title: 'Add a thing', description: 'Why.', ready: true, ...over }
    }
  ];
  const linearRead = {
    data: {
      teams: { nodes: [{ id: 'team-cod' }] },
      issueLabels: { nodes: [{ id: 'l-ready', team: { key: 'COD' } }] }
    }
  };

  type Opts = {
    args?: Record<string, unknown>;
    ageSecs?: number;
    draft?: unknown;
    draftFails?: boolean;
    read?: unknown;
    fail?: Array<'create' | 'comment' | 'label'>;
    ackLost?: boolean;
    pending?: boolean;
  };
  const run = (opts: Opts = {}) => {
    writeFileSync(
      join(home, 'rows.json'),
      JSON.stringify(
        opts.pending === false
          ? []
          : [
              {
                id: 5,
                at: new Date(Date.now() - (opts.ageSecs ?? 60) * 1000)
                  .toISOString()
                  .replace('Z', '+00:00'),
                args: opts.args ?? { thread: THREAD, event: 11 },
                actor: 'mac'
              }
            ]
      )
    );
    writeFileSync(
      join(home, 'draft.json'),
      JSON.stringify(opts.draft ?? draft())
    );
    writeFileSync(
      join(home, 'read.json'),
      JSON.stringify(opts.read ?? linearRead)
    );
    for (const f of [
      'fail-create',
      'fail-comment',
      'fail-label',
      'lost',
      'draft-fails'
    ]) {
      rmSync(join(home, f), { force: true });
    }
    for (const f of opts.fail ?? []) writeFileSync(join(home, `fail-${f}`), '');
    if (opts.ackLost) writeFileSync(join(home, 'lost'), '');
    if (opts.draftFails) writeFileSync(join(home, 'draft-fails'), '');
    for (const f of [
      'calls',
      'patches',
      'upserts',
      'notes',
      'records',
      'inserts',
      'queries'
    ]) {
      rmSync(join(home, f), { force: true });
    }
    const script = [
      `HOME_DIR="${home}"; DESK_STALE_SECS=7200`,
      'CHAT_READ=CHATREAD; CHAT_CREATE=CHATCREATE; CLOSE_COMMENT=COMMENT; LABEL_PART=LABEL',
      'telemetry_on() { return 0; }',
      'telemetry_host() { print nuc; }',
      // The chat-edit pass, which chat_pass ends with, finds nothing here
      `supabase_select() { [[ "$2" == *kind=eq.chat-edit* ]] && { print -r -- '[]'; return 0; }; print -r -- "$2" >> "${home}/queries"; cat "${home}/rows.json"; }`,
      `supabase_select_checked() { print -r -- "$1 $2" >> "${home}/queries"; [[ -e "${home}/draft-fails" ]] && return 1; cat "${home}/draft.json"; }`,
      'supabase_patch() {',
      `  print -r -- "$1|$2|$3" >> "${home}/patches"`,
      `  if [[ "$1" == chat_threads ]]; then print -r -- '[]'; return 0; fi`,
      `  if [[ -e "${home}/lost" && "$2" == *status=eq.pending* ]]; then print -r -- '[]'; return 0; fi`,
      '  print -r -- "[{\\"id\\":5}]"',
      '}',
      `supabase_insert() { print -r -- "$1|$2" >> "${home}/inserts"; }`,
      `supabase_upsert() { print -r -- "$1|$2|$3|$4" >> "${home}/upserts"; }`,
      `note() { print -r -- "$*" >> "${home}/notes"; }`,
      `record() { print -r -- "$*" >> "${home}/records"; }`,
      'linear() {',
      '  case "$1" in',
      `    CHATREAD) print -r -- "read" >> "${home}/calls"; cat "${home}/read.json" ;;`,
      `    CHATCREATE) print -r -- "create $2" >> "${home}/calls"; [[ -e "${home}/fail-create" ]] && print -r -- '{"errors":[{"message":"boom"}]}' || print -r -- '{"data":{"issueCreate":{"success":true,"issue":{"id":"uuid-77","identifier":"COD-77"}}}}' ;;`,
      `    COMMENT) print -r -- "comment $2" >> "${home}/calls"; [[ -e "${home}/fail-comment" ]] && print '{}' || print -r -- '{"data":{"commentCreate":{"success":true}}}' ;;`,
      `    LABEL) print -r -- "label $2" >> "${home}/calls"; [[ -e "${home}/fail-label" ]] && print '{}' || print -r -- '{"data":{"issueUpdate":{"success":true}}}' ;;`,
      '  esac',
      '}',
      fn('chat_edit_pass'),
      fn('chat_pass'),
      'chat_pass'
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
        kind: at < 0 ? l : l.slice(0, at),
        vars:
          at < 0 ? {} : (JSON.parse(l.slice(at + 1)) as Record<string, string>)
      };
    });
    return {
      stderr: result.stderr,
      calls,
      writes: calls.filter((c) => c.kind !== 'read'),
      queries: lines('queries'),
      patches: lines('patches').map((l) => {
        const [table, query, ...b] = l.split('|');
        return {
          table,
          query,
          body: JSON.parse(b.join('|')) as Record<string, unknown>
        };
      }),
      inserts: lines('inserts').map((l) => {
        const [table, ...b] = l.split('|');
        return { table, rows: JSON.parse(b.join('|')) as unknown[] };
      }),
      upserts: lines('upserts').map(
        (l) =>
          JSON.parse(l.split('|').slice(2, -1).join('|')) as Record<
            string,
            unknown
          >
      ),
      notes: lines('notes'),
      records: lines('records')
    };
  };
  const desk = (r: ReturnType<typeof run>) =>
    r.patches.filter((p) => p.table === 'desk_commands');

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'chat-pass-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it("is found in run.sh and reads this host's pending chat-file commands and the draft", () => {
    expect(fn('chat_pass')).toContain('chat_pass()');
    const r = run();
    expect(r.queries[0]).toContain(
      'host=eq.nuc&status=eq.pending&kind=eq.chat-file'
    );
    expect(r.queries[1]).toBe(
      `chat_events select=id,thread,body&id=eq.11&thread=eq.${THREAD}&kind=eq.ticket-draft`
    );
  });

  it('files a ready draft: ack, create, comment, label, note and the agent-text row', () => {
    const r = run();
    expect(desk(r)[0].query).toBe('id=eq.5&status=eq.pending');
    expect(desk(r)[0].body).toMatchObject({ status: 'applied', note: null });
    expect(r.writes).toEqual([
      {
        kind: 'create',
        vars: {
          team: 'team-cod',
          title: 'Add a thing',
          description: 'Why.\n\n_Filed from the desk chat._'
        }
      },
      {
        kind: 'comment',
        vars: {
          id: 'uuid-77',
          body: '**Agent: filed ready from the desk chat**\nFiled ready for the agent by mac.'
        }
      },
      { kind: 'label', vars: { id: 'uuid-77', label: 'l-ready' } }
    ]);
    expect(desk(r)[1]).toMatchObject({
      query: 'id=eq.5',
      body: { note: 'filed COD-77 ready' }
    });
    expect(r.inserts).toEqual([
      {
        table: 'chat_events',
        rows: [
          {
            thread: THREAD,
            kind: 'agent-text',
            body: { text: 'Filed as COD-77, ready for the agent.' }
          }
        ]
      }
    ]);
    expect(r.upserts).toEqual([
      expect.objectContaining({
        event_id: 'desk:5',
        ticket: 'COD-77',
        actor: 'human',
        change: 'filed COD-77 from the desk chat (mac), agent:ready'
      })
    ]);
  });

  it('files a draft that is not ready without the label', () => {
    const r = run({ draft: draft({ ready: false, description: '' }) });
    expect(r.writes.map((c) => c.kind)).toEqual(['create', 'comment']);
    expect(r.writes[0].vars['description']).toBe('_Filed from the desk chat._');
    expect(r.writes[1].vars['body']).toBe(
      '**Agent: filed from the desk chat**\nFiled not ready by mac.'
    );
    expect(desk(r)[1].body).toEqual({ note: 'filed COD-77' });
    expect(r.inserts[0].rows).toEqual([
      expect.objectContaining({ body: { text: 'Filed as COD-77.' } })
    ]);
    expect(r.upserts[0]['change']).toBe(
      'filed COD-77 from the desk chat (mac)'
    );
  });

  it('passes title and description as variables, never through the query', () => {
    const r = run({
      draft: draft({
        title: 'a "quoted" $(x) title',
        description: 'line\nbreak'
      })
    });
    expect(r.writes[0].vars).toMatchObject({
      title: 'a "quoted" $(x) title',
      description: 'line\nbreak\n\n_Filed from the desk chat._'
    });
  });

  it.each([
    ['is missing', [], 'no ticket draft in that thread'],
    ['has an empty title', draft({ title: '' }), 'bad draft title'],
    [
      'has a title over 200',
      draft({ title: 'x'.repeat(201) }),
      'bad draft title'
    ],
    ['has a numeric title', draft({ title: 5 }), 'bad draft title'],
    [
      'has no description',
      draft({ description: null }),
      'bad draft description'
    ],
    [
      'has a description over 20000',
      draft({ description: 'x'.repeat(20001) }),
      'bad draft description'
    ],
    [
      'has a string ready flag',
      draft({ ready: 'true' }),
      'bad draft ready flag'
    ]
  ])('refuses a draft that %s, without touching Linear', (_name, rows, why) => {
    const r = run({ draft: rows });
    expect(r.calls).toEqual([]);
    expect(r.inserts).toEqual([]);
    expect(desk(r)).toHaveLength(1);
    expect(desk(r)[0].body).toMatchObject({ status: 'refused', note: why });
    expect(r.upserts[0]['change']).toBe(
      `chat-file refused from the desk (mac): ${why}`
    );
  });

  it('refuses a bad thread id and an expired row without reading anything', () => {
    const bad = run({ args: { thread: 'x; rm', event: 11 } });
    expect(bad.calls).toEqual([]);
    expect(bad.queries).toHaveLength(1);
    expect(desk(bad)[0].body).toMatchObject({
      status: 'refused',
      note: 'bad draft'
    });
    const old = run({ ageSecs: 3 * 3600 });
    expect(old.calls).toEqual([]);
    expect(desk(old)[0].body).toMatchObject({
      status: 'refused',
      note: 'expired'
    });
  });

  it('refuses a ready draft when the team has no agent:ready label', () => {
    const r = run({
      read: {
        data: {
          teams: { nodes: [{ id: 'team-cod' }] },
          issueLabels: { nodes: [] }
        }
      }
    });
    expect(r.writes).toEqual([]);
    expect(desk(r)[0].body).toMatchObject({
      status: 'refused',
      note: 'no agent:ready label in team COD'
    });
  });

  it('leaves the command pending when the draft or Linear was not read', () => {
    const a = run({ draftFails: true });
    expect(a.calls).toEqual([]);
    expect(desk(a)).toEqual([]);
    expect(a.notes.join('\n')).toContain('tried again next tick');
    const b = run({ read: {} });
    expect(b.writes).toEqual([]);
    expect(desk(b)).toEqual([]);
    expect(b.notes.join('\n')).toContain('tried again next tick');
  });

  it('never files twice: a lost ack creates nothing', () => {
    const r = run({ ackLost: true });
    expect(r.writes).toEqual([]);
    expect(r.inserts).toEqual([]);
    expect(r.upserts).toEqual([]);
    expect(r.notes.join('\n')).toContain('not acked here');
  });

  it('refuses the command with the error when Linear did not create the ticket, and does not retry', () => {
    const r = run({ fail: ['create'] });
    expect(r.writes.map((c) => c.kind)).toEqual(['create']);
    expect(desk(r)).toHaveLength(2);
    expect(desk(r)[1].body).toEqual({
      status: 'refused',
      note: 'Linear did not create the ticket: boom'
    });
    expect(r.records.join('\n')).toContain(
      'chat: Linear did not create the ticket: boom'
    );
    expect(r.inserts).toEqual([]);
    expect(r.upserts[0]).toMatchObject({ ticket: null });
  });

  it('keeps the command applied, naming the ticket, when its comment failed, and skips the label', () => {
    const r = run({ fail: ['comment'] });
    expect(r.writes.map((c) => c.kind)).toEqual(['create', 'comment']);
    expect(desk(r)[1].body).toEqual({
      note: 'filed COD-77, but its comment failed and agent:ready was not added'
    });
    expect(r.records.join('\n')).toContain(
      'COD-77 chat: filed COD-77, but its comment failed'
    );
    expect(r.upserts[0]['ticket']).toBe('COD-77');
  });

  it('keeps the command applied, naming the ticket, when the label failed', () => {
    const r = run({ fail: ['label'] });
    expect(r.writes.map((c) => c.kind)).toEqual(['create', 'comment', 'label']);
    expect(desk(r)[1].body).toEqual({
      note: 'filed COD-77, but agent:ready was not added'
    });
    expect(r.inserts[0].rows).toEqual([
      expect.objectContaining({
        body: { text: 'Filed as COD-77, but agent:ready was not added.' }
      })
    ]);
  });

  it('closes the threads idle for 7 days, once per run, even with nothing pending', () => {
    const r = run({ pending: false });
    const sweep = r.patches.filter((p) => p.table === 'chat_threads');
    expect(sweep).toHaveLength(1);
    expect(sweep[0].body).toEqual({ status: 'closed' });
    const cut =
      /^status=eq\.open&updated_at=lt\.(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)&or=\(reopened_at\.is\.null,reopened_at\.lt\.\1\)$/.exec(
        sweep[0].query
      )?.[1];
    expect(cut).toBeDefined();
    const age = Date.now() - Date.parse(cut as string);
    expect(Math.abs(age - 7 * 86400_000)).toBeLessThan(60_000);
  });
});

// Apply on a ticket-edit card in the desk chat: the edit is read, the ticket checked, the command
// acked, then one field of the ticket written
describe('desk.sh chat_edit_pass', () => {
  const fn = (name: string) =>
    `${DESK}\n${SCRIPT}`.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;

  const THREAD = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b';
  const issue = (over: Record<string, unknown> = {}) => ({
    id: 'uuid-12',
    title: 'Old',
    description: 'Body',
    priority: 3,
    state: { type: 'started' },
    labels: {
      nodes: [
        { id: 'l-bug', name: 'bug' },
        { id: 'l-ar', name: 'agent:ready' }
      ]
    },
    ...over
  });
  const edit = (over: Record<string, unknown> = {}) => ({
    ticket: 'COD-12',
    field: 'title',
    before: 'Old',
    after: 'New',
    why: null,
    ...over
  });
  const teamLabels = [
    { id: 'l-feat', name: 'feature', team: { key: 'COD' } },
    { id: 'l-other', name: 'foreign', team: { key: 'ABC' } }
  ];

  type Opts = {
    body?: unknown;
    rows?: unknown;
    ageSecs?: number;
    args?: Record<string, unknown>;
    issue?: Record<string, unknown> | null;
    labels?: unknown[];
    editFails?: boolean;
    readError?: boolean;
    writeFails?: boolean;
    ackLost?: boolean;
    pending?: boolean;
  };
  const run = (opts: Opts = {}) => {
    writeFileSync(
      join(home, 'rows.json'),
      JSON.stringify(
        opts.pending === false
          ? []
          : [
              {
                id: 5,
                at: new Date(Date.now() - (opts.ageSecs ?? 60) * 1000)
                  .toISOString()
                  .replace('Z', '+00:00'),
                args: opts.args ?? { thread: THREAD, event: 11 },
                actor: 'mac'
              }
            ]
      )
    );
    writeFileSync(
      join(home, 'event.json'),
      JSON.stringify(
        opts.rows ?? [{ id: 11, thread: THREAD, body: opts.body ?? edit() }]
      )
    );
    writeFileSync(
      join(home, 'read.json'),
      JSON.stringify(
        opts.readError
          ? { errors: [{ message: 'down' }] }
          : {
              data: {
                issue: opts.issue === undefined ? issue() : opts.issue,
                issueLabels: { nodes: opts.labels ?? teamLabels }
              }
            }
      )
    );
    for (const f of ['fail-write', 'lost', 'edit-fails']) {
      rmSync(join(home, f), { force: true });
    }
    if (opts.writeFails) writeFileSync(join(home, 'fail-write'), '');
    if (opts.ackLost) writeFileSync(join(home, 'lost'), '');
    if (opts.editFails) writeFileSync(join(home, 'edit-fails'), '');
    for (const f of [
      'calls',
      'patches',
      'upserts',
      'notes',
      'records',
      'inserts',
      'queries'
    ]) {
      rmSync(join(home, f), { force: true });
    }
    const script = [
      `HOME_DIR="${home}"; DESK_STALE_SECS=7200`,
      'CHAT_EDIT_READ=EDITREAD; CHAT_EDIT_WRITE=EDITWRITE',
      'telemetry_on() { return 0; }',
      'telemetry_host() { print nuc; }',
      `supabase_select() { print -r -- "$2" >> "${home}/queries"; cat "${home}/rows.json"; }`,
      `supabase_select_checked() { print -r -- "$1 $2" >> "${home}/queries"; [[ -e "${home}/edit-fails" ]] && return 1; cat "${home}/event.json"; }`,
      'supabase_patch() {',
      `  print -r -- "$1|$2|$3" >> "${home}/patches"`,
      `  if [[ -e "${home}/lost" && "$2" == *status=eq.pending* ]]; then print -r -- '[]'; return 0; fi`,
      '  print -r -- "[{\\"id\\":5}]"',
      '}',
      `supabase_insert() { print -r -- "$1|$2" >> "${home}/inserts"; }`,
      `supabase_upsert() { print -r -- "$1|$2|$3|$4" >> "${home}/upserts"; }`,
      `note() { print -r -- "$*" >> "${home}/notes"; }`,
      `record() { print -r -- "$*" >> "${home}/records"; }`,
      'linear() {',
      '  case "$1" in',
      `    EDITREAD) print -r -- "read $2" >> "${home}/calls"; cat "${home}/read.json" ;;`,
      `    EDITWRITE) print -r -- "write $2" >> "${home}/calls"; [[ -e "${home}/fail-write" ]] && print -r -- '{"errors":[{"message":"boom"}]}' || print -r -- '{"data":{"issueUpdate":{"success":true}}}' ;;`,
      '  esac',
      '}',
      fn('chat_edit_pass'),
      'chat_edit_pass'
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
      reads: calls.filter((c) => c.kind === 'read'),
      writes: calls.filter((c) => c.kind === 'write'),
      queries: lines('queries'),
      patches: lines('patches').map((l) => {
        const [table, query, ...b] = l.split('|');
        return {
          table,
          query,
          body: JSON.parse(b.join('|')) as Record<string, unknown>
        };
      }),
      inserts: lines('inserts').map((l) => {
        const [table, ...b] = l.split('|');
        return { table, rows: JSON.parse(b.join('|')) as unknown[] };
      }),
      upserts: lines('upserts').map(
        (l) =>
          JSON.parse(l.split('|').slice(2, -1).join('|')) as Record<
            string,
            unknown
          >
      ),
      notes: lines('notes'),
      records: lines('records')
    };
  };
  const desk = (r: ReturnType<typeof run>) =>
    r.patches.filter((p) => p.table === 'desk_commands');
  // A refusal: acked refused with the note, nothing written, the activity row says why
  const refused = (r: ReturnType<typeof run>, why: string) => {
    expect(r.writes).toEqual([]);
    expect(r.inserts).toEqual([]);
    expect(desk(r)).toHaveLength(1);
    expect(desk(r)[0].query).toBe('id=eq.5&status=eq.pending');
    expect(desk(r)[0].body).toMatchObject({ status: 'refused', note: why });
    expect(r.upserts[0]).toMatchObject({
      event_id: 'desk:5',
      ticket: 'COD-12',
      actor: 'human',
      change: `chat-edit refused from the desk (mac): ${why}`
    });
  };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'chat-edit-pass-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it("reads this host's pending chat-edit commands and the ticket-edit row", () => {
    const r = run();
    expect(r.queries[0]).toContain(
      'host=eq.nuc&status=eq.pending&kind=eq.chat-edit'
    );
    expect(r.queries[1]).toBe(
      `chat_events select=id,thread,body&id=eq.11&thread=eq.${THREAD}&kind=eq.ticket-edit`
    );
  });

  it('edits a title: ack first, then one issueUpdate for that field, a note, the agent-text row and the activity row', () => {
    const r = run();
    expect(desk(r)[0].query).toBe('id=eq.5&status=eq.pending');
    expect(desk(r)[0].body).toMatchObject({ status: 'applied', note: null });
    expect(r.reads[0].vars).toEqual({
      id: 'COD-12',
      names: [],
      withLabels: false
    });
    expect(r.writes).toEqual([
      { kind: 'write', vars: { id: 'uuid-12', input: { title: 'New' } } }
    ]);
    expect(desk(r)[1]).toMatchObject({
      query: 'id=eq.5',
      body: { note: 'edited COD-12 title' }
    });
    expect(r.inserts).toEqual([
      {
        table: 'chat_events',
        rows: [
          {
            thread: THREAD,
            kind: 'agent-text',
            body: { text: "Edited COD-12's title." }
          }
        ]
      }
    ]);
    expect(r.upserts).toEqual([
      expect.objectContaining({
        event_id: 'desk:5',
        ticket: 'COD-12',
        actor: 'human',
        change: 'edited COD-12 title from the desk chat (mac)'
      })
    ]);
  });

  it('writes a description exactly, treating a null description as empty', () => {
    const a = run({
      body: edit({ field: 'description', before: '', after: 'Line\n\n' }),
      issue: issue({ description: null })
    });
    expect(a.writes[0].vars).toEqual({
      id: 'uuid-12',
      input: { description: 'Line\n\n' }
    });
    const b = run({
      body: edit({ field: 'description', before: 'Body', after: 'Body more ' })
    });
    expect(b.writes[0].vars['input']).toEqual({ description: 'Body more ' });
  });

  describe('a description read through the chat', () => {
    const url = 'https://linear.app/codeware/issue/COD-7/slug';
    const link = `[COD-7](${url})`;
    const tag = `<issue id="77694187-aaaa" label="COD-7" href="${url}" />`;
    const description = (before: string, after: string, stored: string) =>
      run({
        body: edit({ field: 'description', before, after }),
        issue: issue({ description: stored })
      });

    it('turns a ticket mention tag into the markdown link Linear stores', () => {
      const r = description(`See ${tag}`, `See ${tag} now`, `See ${link}`);
      expect(desk(r)[0].body).toMatchObject({ status: 'applied' });
      expect(r.writes[0].vars['input']).toEqual({
        description: `See ${link} now`
      });
      expect(JSON.stringify(r.writes)).not.toContain('<issue');
    });

    it('reads attributes in any order and unescapes their values', () => {
      const swapped = `<issue href="${url}?a=1&amp;b=2" label="COD&amp;7"/>`;
      const stored = `[COD&7](${url}?a=1&b=2)`;
      const r = description(
        `See ${swapped}`,
        `See ${swapped}!`,
        `See ${stored}`
      );
      expect(desk(r)[0].body).toMatchObject({ status: 'applied' });
      expect(r.writes[0].vars['input']).toEqual({
        description: `See ${stored}!`
      });
    });

    it('turns an escaped tilde into a tilde', () => {
      const r = description('About \\~5 min', 'About \\~6 min', 'About ~5 min');
      expect(desk(r)[0].body).toMatchObject({ status: 'applied' });
      expect(r.writes[0].vars['input']).toEqual({
        description: 'About ~6 min'
      });
    });

    it('refuses an unmapped mention tag before reading Linear', () => {
      const r = description(
        'Ask <user id="u-1" name="Hakan" />',
        'Ask nobody',
        'Ask Hakan'
      );
      expect(r.reads).toEqual([]);
      refused(r, 'unknown mention user');
    });

    it('refuses an issue tag it cannot turn into a link', () => {
      const r = description('See <issue id="x" />', 'See none', 'See x');
      expect(r.reads).toEqual([]);
      refused(r, 'unknown mention issue');
    });

    it('leaves a plain < and other tags alone', () => {
      const r = description('a < b <ul>', 'a < b <ul> and c', 'a < b <ul>');
      expect(desk(r)[0].body).toMatchObject({ status: 'applied' });
      expect(r.writes[0].vars['input']).toEqual({
        description: 'a < b <ul> and c'
      });
    });

    it('reads a placeholder without attributes as plain text', () => {
      const text = 'ssh <user>@host, attend <issue-id>, <u>x</u>';
      const r = description(text, `${text}.`, text);
      expect(desk(r)[0].body).toMatchObject({ status: 'applied' });
      expect(r.writes[0].vars['input']).toEqual({ description: `${text}.` });
    });

    it('does not convert a title', () => {
      const r = run({
        body: edit({ field: 'title', before: `T ${tag}`, after: 'T' }),
        issue: issue({ title: `T ${link}` })
      });
      refused(r, 'changed since');
    });
  });

  it('writes a priority as Linear’s number', () => {
    const r = run({
      body: edit({ field: 'priority', before: 'Medium', after: 'Urgent' })
    });
    expect(r.writes[0].vars).toEqual({ id: 'uuid-12', input: { priority: 1 } });
    const none = run({
      body: edit({ field: 'priority', before: 'Medium', after: 'None' })
    });
    expect(none.writes[0].vars['input']).toEqual({ priority: 0 });
  });

  it('edits labels with only the added and removed ids, never the full list', () => {
    const r = run({
      body: edit({
        field: 'labels',
        before: 'bug, agent:ready',
        after: 'agent:ready, feature'
      })
    });
    expect(r.reads[0].vars).toEqual({
      id: 'COD-12',
      names: ['feature'],
      withLabels: true
    });
    expect(r.writes).toEqual([
      {
        kind: 'write',
        vars: {
          id: 'uuid-12',
          input: { addedLabelIds: ['l-feat'], removedLabelIds: ['l-bug'] }
        }
      }
    ]);
    const input = r.writes[0].vars['input'] as Record<string, unknown>;
    expect(input).not.toHaveProperty('labelIds');
    expect(JSON.stringify(input)).not.toContain('l-ar');
    expect(r.upserts[0]['change']).toBe(
      'edited COD-12 labels from the desk chat (mac)'
    );
  });

  it('omits an empty added or removed list', () => {
    const add = run({
      body: edit({
        field: 'labels',
        before: 'bug, agent:ready',
        after: 'bug, agent:ready, feature'
      })
    });
    expect(add.writes[0].vars['input']).toEqual({ addedLabelIds: ['l-feat'] });
    const remove = run({
      body: edit({
        field: 'labels',
        before: 'bug, agent:ready',
        after: 'agent:ready'
      })
    });
    expect(remove.reads[0].vars).toEqual({
      id: 'COD-12',
      names: [],
      withLabels: false
    });
    expect(remove.writes[0].vars['input']).toEqual({
      removedLabelIds: ['l-bug']
    });
  });

  it('clears every removable label when the card says none', () => {
    const r = run({
      issue: issue({ labels: { nodes: [{ id: 'l-bug', name: 'bug' }] } }),
      body: edit({ field: 'labels', before: 'bug', after: '' })
    });
    expect(r.writes[0].vars['input']).toEqual({ removedLabelIds: ['l-bug'] });
  });

  it('reads a title edit without the label lookup', () => {
    const r = run();
    expect(r.reads[0].vars['withLabels']).toBe(false);
  });

  it.each([
    ['bug,agent:ready', 'bug,agent:ready,feature'],
    ['bug, agent:ready', 'bug, agent:ready, feature'],
    ['bug,  agent:ready ', 'bug ,agent:ready,feature']
  ])('splits label lists on commas and trims names (%s)', (before, after) => {
    const r = run({ body: edit({ field: 'labels', before, after }) });
    expect(r.reads[0].vars['names']).toEqual(['feature']);
    expect(r.writes[0].vars['input']).toEqual({ addedLabelIds: ['l-feat'] });
  });

  it('reads `bug,ui` and `bug, ui` as the same labels', () => {
    refused(
      run({
        issue: issue({
          labels: {
            nodes: [
              { id: 'l-bug', name: 'bug' },
              { id: 'l-ui', name: 'ui' }
            ]
          }
        }),
        body: edit({ field: 'labels', before: 'bug,ui', after: 'bug, ui' })
      }),
      'no change'
    );
  });

  it.each(['completed', 'canceled', 'duplicate'])(
    'refuses a ticket in a %s state (closed)',
    (type) => {
      const r = run({ issue: issue({ state: { type } }) });
      expect(r.reads).toHaveLength(1);
      refused(r, 'closed');
    }
  );

  it.each([
    ['title', edit(), { title: 'Edited meanwhile' }],
    [
      'description',
      edit({ field: 'description', before: 'Body', after: 'X' }),
      { description: null }
    ],
    [
      'priority',
      edit({ field: 'priority', before: 'Medium', after: 'High' }),
      { priority: 4 }
    ],
    [
      'labels',
      edit({ field: 'labels', before: 'bug', after: 'bug, feature' }),
      undefined
    ]
  ])('refuses a changed %s (changed since)', (_name, body, over) => {
    const r = run({ body, issue: issue(over) });
    refused(r, 'changed since');
  });

  it('compares labels as sets, so order and spacing are no change', () => {
    const r = run({
      body: edit({
        field: 'labels',
        before: 'agent:ready,  bug',
        after: 'bug, agent:ready'
      })
    });
    refused(r, 'no change');
  });

  it.each([
    ['adds', 'bug, agent:ready', 'bug, agent:ready, agent:planned'],
    ['adds in any case', 'bug, agent:ready', 'bug, agent:ready, Agent:Foo'],
    ['removes', 'bug, agent:ready', 'bug'],
    ['adds agent-idea', 'bug, agent:ready', 'bug, agent:ready, agent-idea'],
    ['adds sentry', 'bug, agent:ready', 'bug, agent:ready, Sentry'],
    ['adds renovate', 'bug, agent:ready', 'bug, agent:ready, renovate'],
    ['adds later', 'bug, agent:ready', 'bug, agent:ready, later']
  ])('refuses a label edit that %s (queue label)', (_name, before, after) => {
    const r = run({ body: edit({ field: 'labels', before, after }) });
    refused(r, 'queue label');
  });

  it.each(['agent-idea', 'sentry', 'renovate', 'later', 'Later'])(
    'refuses a label edit that removes %s (queue label)',
    (name) => {
      const r = run({
        issue: issue({
          labels: {
            nodes: [
              { id: 'l-bug', name: 'bug' },
              { id: 'l-q', name }
            ]
          }
        }),
        body: edit({ field: 'labels', before: `bug, ${name}`, after: 'bug' })
      });
      refused(r, 'queue label');
    }
  );

  it('leaves existing queue labels untouched when other labels change', () => {
    const r = run({
      issue: issue({
        labels: {
          nodes: [
            { id: 'l-bug', name: 'bug' },
            { id: 'l-ar', name: 'agent:ready' },
            { id: 'l-s', name: 'sentry' },
            { id: 'l-r', name: 'renovate' },
            { id: 'l-l', name: 'later' }
          ]
        }
      }),
      body: edit({
        field: 'labels',
        before: 'bug, agent:ready, sentry, renovate, later',
        after: 'agent:ready, sentry, renovate, later, feature'
      })
    });
    expect(r.writes[0].vars['input']).toEqual({
      addedLabelIds: ['l-feat'],
      removedLabelIds: ['l-bug']
    });
  });

  it('trims trailing whitespace before comparing a description', () => {
    const r = run({
      body: edit({ field: 'description', before: 'Body\n', after: 'New' })
    });
    expect(r.writes[0].vars['input']).toEqual({ description: 'New' });
    refused(
      run({
        body: edit({ field: 'description', before: 'Body\n', after: 'Body  ' })
      }),
      'no change'
    );
  });

  it('takes No priority as None in before and after', () => {
    const a = run({
      issue: issue({ priority: 0 }),
      body: edit({ field: 'priority', before: 'No priority', after: 'High' })
    });
    expect(a.writes[0].vars['input']).toEqual({ priority: 2 });
    const b = run({
      body: edit({ field: 'priority', before: 'Medium', after: 'No priority' })
    });
    expect(b.writes[0].vars['input']).toEqual({ priority: 0 });
  });

  it('refuses a label the team does not have, naming it', () => {
    const r = run({
      body: edit({
        field: 'labels',
        before: 'bug, agent:ready',
        after: 'bug, agent:ready, nope, foreign'
      })
    });
    expect(r.reads[0].vars['names']).toEqual(['foreign', 'nope']);
    refused(r, 'unknown label foreign');
  });

  it('refuses a priority that is not one of the five names', () => {
    const r = run({
      body: edit({ field: 'priority', before: 'Medium', after: 'Critical' })
    });
    refused(r, 'bad priority');
  });

  it.each([
    ['title', edit({ before: 'Old', after: 'Old' })],
    ['priority', edit({ field: 'priority', before: 'Medium', after: 'Medium' })]
  ])('refuses an edit of the %s that changes nothing', (_name, body) => {
    refused(run({ body }), 'no change');
  });

  it('refuses a ticket Linear does not have', () => {
    refused(run({ issue: null }), 'no such ticket');
  });

  it.each([
    ['is missing', [], 'no ticket edit in that thread'],
    [
      'has a ticket that is not a COD key',
      [{ id: 11, thread: THREAD, body: edit({ ticket: 'COD-1; x' }) }],
      'bad edit ticket'
    ],
    [
      'has a field outside the four',
      [{ id: 11, thread: THREAD, body: edit({ field: 'state' }) }],
      'bad edit field'
    ],
    [
      'has a before over 20000',
      [{ id: 11, thread: THREAD, body: edit({ before: 'x'.repeat(20001) }) }],
      'bad edit before'
    ],
    [
      'has a numeric after',
      [{ id: 11, thread: THREAD, body: edit({ after: 5 }) }],
      'bad edit after'
    ]
  ])('refuses an edit that %s, without touching Linear', (_name, rows, why) => {
    const r = run({ rows });
    expect(r.calls).toEqual([]);
    expect(r.inserts).toEqual([]);
    expect(desk(r)).toHaveLength(1);
    expect(desk(r)[0].body).toMatchObject({ status: 'refused', note: why });
    expect(r.upserts[0]['change']).toBe(
      `chat-edit refused from the desk (mac): ${why}`
    );
  });

  it('refuses a bad thread id and an expired row without reading anything', () => {
    const bad = run({ args: { thread: 'x; rm', event: 11 } });
    expect(bad.calls).toEqual([]);
    expect(bad.queries).toHaveLength(1);
    expect(desk(bad)[0].body).toMatchObject({
      status: 'refused',
      note: 'bad edit'
    });
    const old = run({ ageSecs: 3 * 3600 });
    expect(old.calls).toEqual([]);
    expect(desk(old)[0].body).toMatchObject({
      status: 'refused',
      note: 'expired'
    });
  });

  it('leaves the command pending when the edit or Linear was not read', () => {
    const a = run({ editFails: true });
    expect(a.calls).toEqual([]);
    expect(desk(a)).toEqual([]);
    expect(a.notes.join('\n')).toContain('tried again next tick');
    const b = run({ readError: true });
    expect(b.writes).toEqual([]);
    expect(desk(b)).toEqual([]);
    expect(b.notes.join('\n')).toContain('tried again next tick');
  });

  it('never applies twice: a lost ack writes nothing', () => {
    const r = run({ ackLost: true });
    expect(r.writes).toEqual([]);
    expect(r.inserts).toEqual([]);
    expect(r.upserts).toEqual([]);
    expect(r.notes.join('\n')).toContain('not acked here');
  });

  it('refuses the command with the error when Linear did not take the edit, and does not retry', () => {
    const r = run({ writeFails: true });
    expect(r.writes).toHaveLength(1);
    expect(desk(r)).toHaveLength(2);
    expect(desk(r)[1].body).toEqual({
      status: 'refused',
      note: 'Linear did not take the edit: boom'
    });
    expect(r.records.join('\n')).toContain(
      'COD-12 chat: Linear did not take the edit: boom'
    );
    expect(r.inserts).toEqual([]);
    expect(r.upserts[0]).toMatchObject({
      ticket: 'COD-12',
      change:
        'chat-edit refused from the desk (mac): Linear did not take the edit: boom'
    });
  });

  it('does nothing when no chat-edit is pending', () => {
    const r = run({ pending: false });
    expect(r.calls).toEqual([]);
    expect(r.patches).toEqual([]);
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
    // Under run.sh's own options (set -euo pipefail)
    strict?: boolean;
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
      ...(opts.strict ? ['set -euo pipefail'] : []),
      `HOME_DIR="${home}"; check=${opts.check ?? false}; DESK_STALE_SECS=7200; RERUN_ANSWERS="${home}/rerun-answers"`,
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
      'desk_commands host=eq.nuc&status=eq.pending&kind=not.in.(abandon,apply-retry,drop,done,idea-accept,idea-decline,ready,dismiss-batch,sentry-dismiss,refine-accept,chat-file,chat-edit)&order=id.asc&select=id,at,kind,args,actor'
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

  it('refuses the retired cap and chat-cap commands and writes nothing', () => {
    for (const kind of ['cap', 'chat-cap']) {
      const r = apply([{ id: 1, kind, value: 5 }]);
      expect(statuses(r)).toEqual([
        ['refused', "retired: the plan's windows hold launches now"]
      ]);
      expect(changes(r)).toEqual([
        `${kind} refused from the desk (mac): retired: the plan's windows hold launches now`
      ]);
      expect(file('implement-cap')).toBeNull();
      expect(file('chat-cap')).toBeNull();
    }
  });

  it('sets the plan hold and refuses bad thresholds', () => {
    const ok = apply([
      { id: 1, kind: 'plan-hold', args: { background: 80, work: 95 } }
    ]);
    expect(statuses(ok)).toEqual([['applied', null]]);
    expect(JSON.parse(file('plan-hold.json') ?? '')).toEqual({
      background: 80,
      work: 95
    });
    expect(changes(ok)).toEqual([
      'plan hold set to background 80%, work 95% from the desk (mac)'
    ]);

    for (const args of [
      { background: 96, work: 95 },
      { background: 9, work: 95 },
      { background: 80, work: 101 },
      { background: 80 },
      { background: 80.5, work: 95 }
    ]) {
      const r = apply([{ id: 1, kind: 'plan-hold', args }]);
      expect(statuses(r)).toEqual([['refused', 'bad value']]);
      expect(changes(r)).toEqual([
        'plan-hold refused from the desk (mac): bad value'
      ]);
      expect(JSON.parse(file('plan-hold.json') ?? '')).toEqual({
        background: 80,
        work: 95
      });
    }
  });

  it('refuses a command 3 hours old and applies nothing', () => {
    const r = apply([{ id: 1, kind: 'pause', ageMs: 3 * 3600_000 }]);
    expect(statuses(r)).toEqual([['refused', 'expired']]);
    expect(file('paused')).toBeNull();
    expect(changes(r)).toEqual(['pause refused from the desk (mac): expired']);
  });

  it('leaves an unknown kind pending and notes it once over two ticks', () => {
    const rows = [{ id: 4, kind: 'brand-new' }];
    const first = apply(rows);
    expect(first.patches).toEqual([]);
    expect(first.upserts).toEqual([]);
    expect(first.notes).toEqual([
      'desk command 4 (brand-new): unknown kind, left pending'
    ]);
    const second = apply(rows);
    expect(second.patches).toEqual([]);
    expect(second.notes).toEqual([]);
  });

  it('expires a stale unknown kind as before', () => {
    const r = apply([{ id: 4, kind: 'brand-new', ageMs: 3 * 3600_000 }]);
    expect(statuses(r)).toEqual([['refused', 'expired']]);
    expect(changes(r)).toEqual([
      'brand-new refused from the desk (mac): expired'
    ]);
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

  describe('copilot, merge and rerun', () => {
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

    // The real act under run.sh's options, with gh stubbed: a rerun of one run passes three args
    const rerunStubs = (post: string) => [
      'desk_pr_check() { print -r -- "ok 11"; }',
      'gh_identity() { return 0; }',
      'sleep() { :; }',
      'gh() {',
      `  [[ "$2" == -X ]] && { print -r -- "$*" >> "${join(home, 'posted')}"; ${post}; }`,
      `  if [[ -e "${join(home, 'posted')}" ]]; then print -r -- '2 queued'; else print -r -- '1 completed'; fi`,
      '}',
      RUN_ATTEMPT,
      DESK_PR_ACT
    ];
    const created = `print -r -- $'HTTP/2.0 201 Created\\r\\n\\r\\n'; return 0`;

    it('reruns one run under set -u and writes the attempt to the row and the log', () => {
      const r = apply([{ id: 1, kind: 'rerun', args: pr }], {
        strict: true,
        stubs: rerunStubs(created)
      });
      // On main a bare $4 aborted the act here: the substitution exited 0 with nothing printed, and
      // the row stayed a bare applied with no POST
      expect(r.stderr).toBe('');
      expect(file('posted')).toBe(
        'api -X POST repos/codeware-sthlm/cdwr/actions/runs/11/rerun-failed-jobs --include'
      );
      expect(
        r.patches.map((p) => [p.query, p.body['status'], p.body['note']])
      ).toEqual([
        ['id=eq.1&status=eq.pending', 'applied', null],
        [
          'id=eq.1&status=eq.applied',
          undefined,
          'run 11: HTTP 201, attempt 1→2'
        ]
      ]);
      expect(r.notes).toEqual([
        'desk command 1 (rerun): act on PR 42, target 11',
        'desk command 1 (rerun): act exited 0: run 11: HTTP 201, attempt 1→2',
        'desk command 1 (rerun): applied (run 11: HTTP 201, attempt 1→2)'
      ]);
    });

    it('queues the answer of a rerun that started for rerun_answer_pass', () => {
      apply([{ id: 1, kind: 'rerun', args: pr }], {
        strict: true,
        stubs: rerunStubs(created)
      });
      expect(JSON.parse(file('rerun-answers') ?? 'null')).toEqual({
        ticket: 'COD-7',
        pr: '42',
        actor: 'mac',
        told: 'run 11: HTTP 201, attempt 1→2',
        at: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
      });
    });

    it.each([
      ['refused', 'print -r -- "GitHub refused"; return 1'],
      ['silent', 'return 0']
    ])('queues no answer for a %s rerun', (_n, act) => {
      apply([{ id: 1, kind: 'rerun', args: pr }], {
        stubs: stubs('ok 11', act)
      });
      expect(file('rerun-answers')).toBeNull();
    });

    it('refuses a rerun GitHub accepted when the run did not start', () => {
      const r = apply([{ id: 1, kind: 'rerun', args: pr }], {
        strict: true,
        stubs: [
          ...rerunStubs(created),
          `gh() { [[ "$2" == -X ]] && { ${created}; }; print -r -- '1 completed'; }`
        ]
      });
      expect(statuses(r)).toEqual([
        ['applied', null],
        [
          'refused',
          'GitHub accepted the rerun but started none (run 11: HTTP 201, attempt 1→1 completed)'
        ]
      ]);
      expect(r.notes.at(-1)).toBe(
        'desk command 1 (rerun): refused (GitHub accepted the rerun but started none (run 11: HTTP 201, attempt 1→1 completed))'
      );
    });

    it('refuses a rerun whose act returned 0 with nothing printed, never a bare applied', () => {
      const r = apply([{ id: 1, kind: 'rerun', args: pr }], {
        stubs: stubs('ok 11', 'return 0')
      });
      expect(statuses(r)).toEqual([
        ['applied', null],
        ['refused', 'no output from the act']
      ]);
      expect(changes(r)).toEqual([
        'rerun refused from the desk (mac): no output from the act'
      ]);
    });

    it('logs the act before and after it for copilot, merge and rerun', () => {
      const r = apply(
        [
          { id: 1, kind: 'copilot', args: pr },
          { id: 2, kind: 'merge', args: pr },
          { id: 3, kind: 'rerun', args: pr }
        ],
        {
          stubs: [
            `desk_pr_check() { [[ "$1" == rerun ]] && print -r -- "ok 11 12" || print -r -- "ok PR_node abc123"; }`,
            'desk_pr_act() { [[ "$1" == rerun ]] && print -r -- "run 11: HTTP 201, attempt 1→2"; return 0; }'
          ]
        }
      );
      expect(r.notes).toEqual([
        'desk command 1 (copilot): act on PR 42, target PR_node abc123',
        'desk command 1 (copilot): act exited 0',
        'desk command 1 (copilot): applied',
        'desk command 2 (merge): act on PR 42, target PR_node abc123',
        'desk command 2 (merge): act exited 0',
        'desk command 2 (merge): applied',
        'desk command 3 (rerun): act on PR 42, target 11 12',
        'desk command 3 (rerun): act exited 0: run 11: HTTP 201, attempt 1→2',
        'desk command 3 (rerun): applied (run 11: HTTP 201, attempt 1→2)'
      ]);
      expect(statuses(r)).toEqual([
        ['applied', null],
        ['applied', null],
        ['applied', null],
        [undefined, 'run 11: HTTP 201, attempt 1→2']
      ]);
    });

    it('enqueues a merge through the real act under set -u', () => {
      const r = apply([{ id: 1, kind: 'merge', args: pr }], {
        strict: true,
        stubs: [
          'desk_pr_check() { print -r -- "ok PR_node abc123"; }',
          'gh_identity() { return 0; }',
          'ENQUEUE=q',
          `gh() { print -r -- "$*" >> "${join(home, 'posted')}"; }`,
          DESK_PR_ACT
        ]
      });
      expect(r.stderr).toBe('');
      expect(file('posted')).toBe(
        'api graphql -f query=q -f id=PR_node -f oid=abc123'
      );
      expect(statuses(r)).toEqual([['applied', null]]);
      expect(r.notes.at(-1)).toBe('desk command 1 (merge): applied');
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
          `LOGS="${home}"; SCRATCH="${home}"; WATCH_DIR="${AQ}"; REPO="${home}"`,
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

// plan_hold_view: the `planHold` field of the queue view
describe('run.sh plan_hold_view', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;

  const run = () =>
    JSON.parse(
      spawnSync(
        'zsh',
        [
          '-c',
          [
            `HOME_DIR="${home}"`,
            `watch() { jq -L "${DIR}" "$@"; }`,
            fn('plan_hold_view'),
            'plan_hold_view'
          ].join('\n')
        ],
        { encoding: 'utf8' }
      ).stdout
    );

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'plan-hold-view-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('shows the thresholds the file holds, read', () => {
    writeFileSync(join(home, 'plan-hold.json'), '{"background":60,"work":90}');
    expect(run()).toEqual({ background: 60, work: 90, read: true });
  });

  it('shows the defaults as not read when the file is missing', () => {
    expect(run()).toEqual({ background: 80, work: 95, read: false });
  });

  it('shows the defaults as not read when the file is invalid', () => {
    for (const bad of [
      '{"background":60,"work":50}',
      '{"background":60}',
      'not json',
      ''
    ]) {
      writeFileSync(join(home, 'plan-hold.json'), bad);
      expect(run()).toEqual({ background: 80, work: 95, read: false });
    }
  });

  it('reads a valid file holding the defaults as read', () => {
    writeFileSync(join(home, 'plan-hold.json'), '{"background":80,"work":95}');
    expect(run()).toEqual({ background: 80, work: 95, read: true });
  });

  // The publish merges the thresholds fresh: a paused tick republishes the cached view
  describe('in record_queue_state', () => {
    const publish = (
      cached: string | null,
      watchFn = `jq -L "${DIR}" "$@"`
    ) => {
      if (cached !== null) writeFileSync(join(home, 'queue-view.json'), cached);
      spawnSync(
        'zsh',
        [
          '-c',
          [
            `HOME_DIR="${home}"; check=false; last_outcome=paused; launch_note=""; paused=true; queue_view=""`,
            `watch() { ${watchFn}; }`,
            `note() { print -r -- "$*" >> "${home}/notes"; }`,
            'watch_err() { :; }',
            'telemetry_on() { return 0; }',
            'queue_job_line() { :; }',
            'devlog_next() { :; }',
            'suggest_next() { :; }',
            `telemetry_queue_state() { print -r -- "\${5}" > "${home}/view"; }`,
            fn('plan_hold_view'),
            fn('record_queue_state'),
            'record_queue_state',
            'sleep 0.5'
          ].join('\n')
        ],
        { encoding: 'utf8' }
      );
      return existsSync(join(home, 'view'))
        ? readFileSync(join(home, 'view'), 'utf8').trim()
        : null;
    };

    it('publishes a paused tick with the fresh thresholds over the cached view', () => {
      writeFileSync(
        join(home, 'plan-hold.json'),
        JSON.stringify({ background: 60, work: 90 })
      );
      const view = publish(
        JSON.stringify({
          limit: { max: 5 },
          planHold: { background: 80, work: 95, read: false }
        })
      );
      expect(JSON.parse(view ?? '')).toEqual({
        limit: { max: 5 },
        planHold: { background: 60, work: 90, read: true }
      });
    });

    it('publishes the cached view unchanged, with a note, when the merge fails', () => {
      const cached = JSON.stringify({ limit: { max: 5 } });
      writeFileSync(
        join(home, 'plan-hold.json'),
        JSON.stringify({ background: 60, work: 90 })
      );
      expect(publish(cached, 'return 1')).toBe(cached);
      expect(readFileSync(join(home, 'notes'), 'utf8')).toContain(
        'warn: plan hold'
      );
    });

    it('publishes no view when there is none to merge into', () => {
      expect(publish(null)).toBe('');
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

  const rerunCheck = (ghStub: string) => {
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
      'desk_pr_check rerun COD-5 7'
    ]);
  };
  const runs = JSON.stringify({
    workflow_runs: [
      {
        id: 11,
        workflow_id: 1,
        head_sha: 'abc123',
        status: 'completed',
        conclusion: 'failure',
        run_attempt: 1,
        created_at: '2026-12-26T10:00:00Z'
      }
    ]
  });

  it('names the failed runs on the head for a rerun, reading them for that head', () => {
    const r = rerunCheck(
      `gh() { if [[ "$1 $2" == "api graphql" ]]; then print -r -- '${node}'; else print -r -- "$2" >> "${root}/asked"; print -r -- '${runs}'; fi; }`
    );
    expect(r.stdout.trim()).toBe('ok 11');
    expect(readFileSync(join(root, 'asked'), 'utf8').trim()).toBe(
      'repos/codeware-sthlm/cdwr/actions/runs?head_sha=abc123&per_page=100'
    );
  });

  it('refuses a rerun when the runs cannot be read', () => {
    const r = rerunCheck(
      `gh() { [[ "$1 $2" == "api graphql" ]] && { print -r -- '${node}'; return 0; }; return 1; }`
    );
    expect(r.stdout.trim()).toBe('could not read the runs of PR 7');
  });

  const rerunAct = (args: string, ghStub: string) =>
    sh([
      'gh_identity() { return 0; }',
      `sleep() { print -r -- "$*" >> "${root}/slept"; }`,
      ghStub,
      RUN_ATTEMPT,
      DESK_PR_ACT,
      `desk_pr_act rerun 5 ${args}`,
      'print -r -- "rc=$?"'
    ]);
  // A gh that answers the rerun POST with `post`, and a run's read with `read`, where $n counts
  // that run's reads (1 is the one before the POST)
  const rerunGh = (post: string, read: string) =>
    [
      'gh() {',
      `  print -r -- "$*" >> "${root}/asked"`,
      `  [[ "$2" == -X ]] && { ${post}; }`,
      '  local run=${2##*/} n',
      `  print x >> "${root}/reads.$run"`,
      '  n=${#${(f)"$(<"' + root + '/reads.$run")"}}',
      `  ${read}`,
      '}'
    ].join('\n');
  const created = `print -r -- $'HTTP/2.0 201 Created\\r\\nContent-Length: 0\\r\\n\\r\\n'; return 0`;
  const started = `(( n == 1 )) && print -r -- '1 completed' || print -r -- '2 queued'`;
  const lines = (file: string) =>
    readFileSync(join(root, file), 'utf8').trim().split('\n');

  it('reruns the failed jobs of each run and prints the attempt it started', () => {
    const r = rerunAct('11 12', rerunGh(created, started));
    expect(r.stdout).toBe(
      'run 11: HTTP 201, attempt 1→2; run 12: HTTP 201, attempt 1→2\nrc=0\n'
    );
    const read = (run: number) =>
      `api repos/codeware-sthlm/cdwr/actions/runs/${run} --jq "\\(.run_attempt // 1) \\(.status)"`;
    expect(lines('asked')).toEqual([
      read(11),
      'api -X POST repos/codeware-sthlm/cdwr/actions/runs/11/rerun-failed-jobs --include',
      read(11),
      read(12),
      'api -X POST repos/codeware-sthlm/cdwr/actions/runs/12/rerun-failed-jobs --include',
      read(12)
    ]);
    expect(existsSync(join(root, 'slept'))).toBe(false);
  });

  it('refuses a rerun GitHub accepted when no run started, after five reads', () => {
    const r = rerunAct('11', rerunGh(created, `print -r -- '2 completed'`));
    expect(r.stdout).toBe(
      'GitHub accepted the rerun but started none (run 11: HTTP 201, attempt 2→2 completed)\nrc=1\n'
    );
    expect(lines('reads.11')).toHaveLength(6);
    expect(lines('slept')).toEqual(['2', '2', '2', '2']);
  });

  it('counts a run that starts on a later read, or leaves completed on the same attempt', () => {
    const late = rerunAct(
      '11',
      rerunGh(
        created,
        `(( n < 4 )) && print -r -- '1 completed' || print -r -- '2 in_progress'`
      )
    );
    expect(late.stdout).toBe('run 11: HTTP 201, attempt 1→2\nrc=0\n');
    expect(lines('slept')).toHaveLength(2);
    const queued = rerunAct(
      '12',
      rerunGh(
        created,
        `(( n == 1 )) && print -r -- '2 completed' || print -r -- '2 queued'`
      )
    );
    expect(queued.stdout).toBe('run 12: HTTP 201, attempt 2→2\nrc=0\n');
  });

  it('counts a rerun when one run of several is rerun', () => {
    const r = rerunAct(
      '11 12',
      rerunGh(
        `[[ "$4" == *runs/11/* ]] && { print -r -- 'gh: HTTP 422'; return 1; }; ${created}`,
        started
      )
    );
    expect(r.stdout).toBe(
      'run 11: refused; run 12: HTTP 201, attempt 1→2\nrc=0\n'
    );
  });

  it("tries every run and refuses with GitHub's first words when none is rerun", () => {
    const r = rerunAct(
      '11 12',
      `gh() { print -r -- "$*" >> "${root}/asked"; print -r -- 'gh: HTTP 403'; return 1; }`
    );
    expect(r.stdout).toBe('gh: HTTP 403\nrc=1\n');
    expect(lines('asked').filter((l) => l.includes('-X POST'))).toHaveLength(2);
  });

  it('counts no run from an error body, one already running before the post, or one not read before it', () => {
    const error = rerunAct(
      '11',
      rerunGh(
        created,
        `(( n == 1 )) && print -r -- '1 completed' || print -r -- '{"message":"API rate limit exceeded"}'`
      )
    );
    expect(error.stdout).toBe(
      'GitHub accepted the rerun but started none (run 11: HTTP 201, run not read)\nrc=1\n'
    );
    const running = rerunAct('12', rerunGh(created, `print -r -- '2 queued'`));
    expect(running.stdout).toBe(
      'GitHub accepted the rerun but started none (run 12: HTTP 201, attempt 2→2 queued)\nrc=1\n'
    );
    const unread = rerunAct(
      '13',
      rerunGh(
        created,
        `(( n == 1 )) && print -r -- '{"message":"Server Error"}' || print -r -- '2 queued'`
      )
    );
    expect(unread.stdout).toBe(
      'GitHub accepted the rerun but started none (run 13: HTTP 201, attempt ?→2 queued)\nrc=1\n'
    );
  });

  it('keeps the first refusal over a run accepted but not started, and finds the status past a warning', () => {
    const r = rerunAct(
      '11 12',
      rerunGh(
        `[[ "$4" == *runs/11/* ]] && { print -r -- 'gh: HTTP 403'; return 1; }; print -r -- 'warning: old gh'; ${created}`,
        `print -r -- '1 completed'`
      )
    );
    expect(r.stdout).toBe('gh: HTTP 403\nrc=1\n');
    const late = rerunAct(
      '13',
      rerunGh(`print -r -- 'warning: old gh'; ${created}`, started)
    );
    expect(late.stdout).toBe('run 13: HTTP 201, attempt 1→2\nrc=0\n');
  });

  it("reads GitHub's message past the response headers", () => {
    const r = rerunAct(
      '11',
      rerunGh(
        `print -r -- $'HTTP/2.0 403 Forbidden\\r\\nX-Y: z\\r\\n\\r\\n{"message":"Resource not accessible by integration"}'; print -r -- 'gh: Resource not accessible by integration (HTTP 403)'; return 1`,
        started
      )
    );
    expect(r.stdout).toBe('Resource not accessible by integration\nrc=1\n');
  });

  it('refuses a rerun with no run or a bad run id', () => {
    expect(rerunAct('', 'gh() { return 0; }').stdout).toBe(
      'no run to rerun\nrc=1\n'
    );
    expect(rerunAct('x1', 'gh() { return 0; }').stdout).toBe(
      'bad run id\nrc=1\n'
    );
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
    `${DAILY}\n${SCRIPT}`.match(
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
      expect(allowed).toContain('"$L"__RetrieveEntities');
      expect(allowed).not.toMatch(/__(Update|Create|Post|Edit)/);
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
    expect(`${SCRIPT}\n${DAILY}`.match(/\bdevlog_run\b/g)).toHaveLength(2);
    const idle = SCRIPT.slice(SCRIPT.indexOf('if [[ -z "$ready" ]]; then'));
    // Only when the review leaves the tick
    expect(idle).toContain(
      'elif [[ "$(devlog_gate)" == due ]]; then devlog_run\n'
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

describe('run.sh review session', () => {
  const fn = (name: string) =>
    `${DAILY}\n${SCRIPT}`.match(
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
      expect(allowed).toContain('"$L"__RetrieveEntities');
      expect(allowed).not.toMatch(/__(Update|Create|Post|Edit)/);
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
  it.each([
    'suggest_run',
    'devlog_run',
    'review_run',
    'refine_run',
    'triage_run'
  ])('%s denies force-push.sh', (name) => {
    // triage_run lives in triage.sh
    const run =
      name === 'triage_run'
        ? (TRIAGE.match(/^triage_run\(\) \{\n[\s\S]*?\n\}\n/m)?.[0] ?? '')
        : fn(name);
    expect(run).not.toBe('');
    const from = run.indexOf('--disallowedTools');
    const denied = run.slice(from, run.indexOf('--tools "', from));
    expect(denied).toContain('"Bash(*force-push.sh*)"');
  });

  it('takes the idle tick after the suggestion and before the devlog', () => {
    expect(`${SCRIPT}\n${DAILY}`.match(/\breview_run\b/g)).toHaveLength(3);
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
    // As Supabase prints a timestamp: microseconds and an offset
    const sweepAt = (daysAgo: number) =>
      `${new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 19)}.123456+00:00`;
    // review_run over stubs: claude prints the given result, node stands in for review-check
    const review = (opts: {
      result?: string;
      check?: 'pass' | 'fail';
      store?: 'pass' | 'fail';
      limited?: boolean;
      // What the session leaves at the out file: a plain file unless told
      out?: 'plain' | 'symlink' | 'missing';
      files?: Record<string, string>;
      flow?: 'read' | 'fail';
      // The stored sweep: its newest row, one older than 14 days, one with an empty index,
      // none yet, or a failed read (the default)
      sweep?: 'stored' | 'stale' | 'empty' | 'none' | 'fail';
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
        `flow_read() { ${
          opts.flow === 'read'
            ? 'print -r -- \'{}\' > "$1"; return 0'
            : 'return 1'
        }; }`,
        `claude() { print -r -- "$*" >> "${t('claude')}"; ${out}print -r -- '${result}'; ${opts.limited ? 'return 1' : 'return 0'}; }`,
        `supabase_select() { print -r -- "$*" >> "${t('select')}"; case "$1" in
          review_dismissals) print -r -- '[{"finding_id":"a:COD-1:0123abcd","at":"2026-11-01T08:00:00Z","note":"fine"},{"finding_id":"b:COD-2:0123abcd","at":"2026-11-02T08:00:00Z","note":null}]' ;;
          *) print -r -- '[{"findings":[{"id":"a:COD-1:0123abcd","ticket":"COD-1","kind":"a","key":"k","severity":"note","evidence":[],"fix":"do it"}]}]' ;;
        esac; }`,
        `supabase_select_checked() { print -r -- "$*" >> "${t('checked')}"; ${
          opts.sweep === undefined || opts.sweep === 'fail'
            ? 'return 1'
            : opts.sweep === 'none'
              ? "print -r -- '[]'"
              : `case "$1" in
                refinements) print -r -- '[{"id":7,"at":"${sweepAt(opts.sweep === 'stale' ? 15 : 1)}"}]' ;;
                *) print -r -- '${
                  opts.sweep === 'empty'
                    ? '[]'
                    : '[{"ticket":"COD-5","title":"Top","score":90,"extra":1},{"ticket":"COD-7","title":"Next","score":80}]'
                }' ;;
              esac`
        }; }`,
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
        'usage_hold() { return 1; }',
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
        checked: lines('checked'),
        notices: lines('notice'),
        claudes: lines('claude'),
        notes: lines('note')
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

    it('passes the flow file to the session, after dismissed=', () => {
      const r = review({ flow: 'read' });
      expect(r.claudes[0]).toContain(
        `dismissed=${home}/review-dismissed.json flow=${home}/review-flow.json index=none out=`
      );
      expect(r.notes.join('\n')).not.toContain('flow not read');
    });

    it('passes flow=none and notes it when the flow was not read', () => {
      const r = review({ flow: 'fail' });
      expect(r.claudes[0]).toContain('dismissed=');
      expect(r.claudes[0]).toContain(' flow=none index=none out=');
      expect(r.notes.join('\n')).toContain('warn: review: flow not read');
    });

    it('hands a stored sweep: its top tickets to the session and the check', () => {
      const r = review({ sweep: 'stored' });
      expect(r.checked).toEqual([
        'refinements select=id,at&order=at.desc&limit=1',
        'ticket_index select=ticket,title,score&refinement=eq.7&order=score.desc,ticket.asc&limit=50'
      ]);
      expect(JSON.parse(file('review-index.json') ?? '')).toEqual({
        at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:]{8}\.123456\+00:00$/),
        tickets: [
          { ticket: 'COD-5', title: 'Top', score: 90 },
          { ticket: 'COD-7', title: 'Next', score: 80 }
        ]
      });
      expect(r.claudes[0]).toContain(`index=${home}/review-index.json out=`);
      expect(r.nodes[0]).toMatch(
        /--model opus --index \S*\/review-index\.json --json$/
      );
    });

    it.each(['none', 'fail', 'stale', 'empty'] as const)(
      'runs as before with a sweep read that is %s',
      (sweep) => {
        const r = review({ sweep, files: { 'review-index.json': '{}' } });
        expect(file('review-index.json')).toBeNull();
        expect(r.claudes[0]).toContain(' index=none out=');
        expect(r.nodes[0]).not.toContain('--index');
        expect(r.inserts).toHaveLength(1);
      }
    );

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

describe('run.sh refine session', () => {
  const fn = (name: string) =>
    `${DAILY}\n${SCRIPT}`.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;
  const dir = fileURLToPath(new URL('../../../agent-queue', import.meta.url));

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
    stamp?: string,
    heldUntil?: number
  ) => {
    if (stamp) writeFileSync(join(home, 'refine-ran-on'), `${stamp}\n`);
    if (heldUntil !== undefined)
      writeFileSync(join(home, 'refine-held-until'), `${heldUntil}\n`);
    return spawnSync(
      'zsh',
      [
        '-c',
        [
          `HOME_DIR="${home}"`,
          `REFINE_DAYS="${env.days ?? '7'}"`,
          `SUGGEST_HOUR="${env.hour}"`,
          fn('stamp_age'),
          fn('refine_gate'),
          'refine_gate'
        ].join('\n')
      ],
      { encoding: 'utf8' }
    ).stdout.trim();
  };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'refine-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  describe('the gate', () => {
    it('is off when the interval is 0 or not a number', () => {
      expect(gate({ days: '0', hour: '0' })).toBe('off');
      expect(gate({ days: 'weekly', hour: '0' })).toBe('off');
    });

    it('is done for the week after a run', () => {
      expect(gate({ hour: '0' }, day(0))).toBe('done, next in 7 day(s)');
      expect(gate({ hour: '0' }, day(2))).toBe('done, next in 5 day(s)');
    });

    it('waits for the hour', () => {
      expect(gate({ hour: '24' })).toBe('not before 24:00');
    });

    it('is held while a failed run waits, before the hour check', () => {
      const soon = Math.floor(Date.now() / 1000) + 3600;
      expect(gate({ hour: '24' }, undefined, soon)).toMatch(
        /^held until \d\d:\d\d$/
      );
      expect(gate({ hour: '0' }, undefined, soon)).toMatch(
        /^held until \d\d:\d\d$/
      );
    });

    it('is off or done before it is held', () => {
      const soon = Math.floor(Date.now() / 1000) + 3600;
      expect(gate({ days: '0', hour: '0' }, undefined, soon)).toBe('off');
      expect(gate({ hour: '0' }, day(0), soon)).toBe('done, next in 7 day(s)');
    });

    it('is due again once the hold has passed', () => {
      const past = Math.floor(Date.now() / 1000) - 60;
      expect(gate({ hour: '0' }, undefined, past)).toBe('due');
    });

    it('is due a week later, once past the hour', () => {
      expect(gate({ hour: '0' })).toBe('due');
      expect(gate({ hour: '0' }, day(8))).toBe('due');
    });
  });

  it('runs only from the idle block, after the review and the devlog', () => {
    expect(`${SCRIPT}\n${DAILY}`.match(/\brefine_run\b/g)).toHaveLength(2);
    const idle = SCRIPT.slice(SCRIPT.indexOf('if [[ -z "$ready" ]]; then'));
    expect(idle).toContain(
      'elif [[ "$(refine_gate)" == due ]]; then refine_run'
    );
    expect(idle.indexOf('devlog_gate')).toBeLessThan(
      idle.indexOf('refine_gate')
    );
  });

  it('reports the gate on --check, idle or not', () => {
    expect(
      SCRIPT.match(/print -r -- "refine: \$\(refine_gate\)"/g)
    ).toHaveLength(2);
  });

  it('reads the open tickets a page at a time, with the facts the pick needs', () => {
    const query = DAILY.match(
      /read -r -d '' REFINE_TICKETS <<'GQL' \|\| true\n([\s\S]*?)\nGQL\n/
    )?.[1];
    expect(query).toContain('query($after: String)');
    expect(query).toContain('issues(first: 100, after: $after');
    expect(query).toContain('pageInfo { hasNextPage endCursor }');
    expect(query).toContain('labels(first: 50)');
    expect(query).toContain('relations(first: 50)');
    expect(query).toContain('project { state }');
  });

  describe('refine_tickets', () => {
    // linear stands in for the bulk read: the given answers one call after the other, a null one a failure
    const read = (answers: Array<string | null>) => {
      const file = join(home, 'tickets.json');
      mkdirSync(join(home, 'logs'), { recursive: true });
      answers.forEach((a, i) => {
        if (a !== null)
          writeFileSync(join(home, `answer-${i + 1}.json`), `${a}\n`);
      });
      const r = spawnSync(
        'zsh',
        [
          '-c',
          [
            `HOME_DIR="${home}"; REFINE_TICKETS=query`,
            `note() { print -r -- "$*" >> "${home}/notes"; }`,
            `watch() { jq -L "${dir}" "$@"; }`,
            `linear() { local c=$(( $(cat "${home}/calls" 2>/dev/null || print 0) + 1 )); print $c > "${home}/calls"; print -r -- "$2" >> "${home}/vars"; cat "${home}/answer-$c.json" 2>/dev/null; }`,
            fn('refine_tickets'),
            `refine_tickets "${file}"`
          ].join('\n')
        ],
        { encoding: 'utf8', env: { PATH: process.env['PATH'] ?? '' } }
      );
      return {
        status: r.status,
        file: existsSync(file)
          ? (JSON.parse(readFileSync(file, 'utf8')) as unknown)
          : null,
        pages: existsSync(`${file}.pages`),
        calls: existsSync(join(home, 'calls'))
          ? Number(readFileSync(join(home, 'calls'), 'utf8'))
          : 0,
        vars: existsSync(join(home, 'vars'))
          ? readFileSync(join(home, 'vars'), 'utf8').trim().split('\n')
          : [],
        notes: existsSync(join(home, 'notes'))
          ? readFileSync(join(home, 'notes'), 'utf8')
          : ''
      };
    };

    const answer = (id: string, next: string | null = null) =>
      JSON.stringify({
        data: {
          issues: {
            pageInfo: { hasNextPage: next !== null, endCursor: next },
            nodes: [
              {
                identifier: id,
                title: 'A ticket',
                priority: 2,
                updatedAt: '2026-12-20T08:00:00.000Z',
                labels: { nodes: [{ name: 'agent:review' }] },
                project: null,
                relations: { nodes: [] }
              }
            ]
          }
        }
      });
    const listed = (id: string) => ({
      ticket: id,
      title: 'A ticket',
      priority: 2,
      blocks: 0,
      project: null,
      worked: true,
      updatedAt: '2026-12-20T08:00:00.000Z'
    });

    it('writes the tickets as the schema lists them', () => {
      const r = read([answer('COD-7')]);
      expect(r.status).toBe(0);
      expect(r.file).toEqual([listed('COD-7')]);
      expect(r.vars).toEqual(['{"after":null}']);
      expect(r.pages).toBe(false);
    });

    it('pages on from the end cursor, and merges the pages in order', () => {
      const r = read([
        answer('COD-7', 'c1'),
        answer('COD-3', 'c2'),
        answer('COD-9')
      ]);
      expect(r.status).toBe(0);
      expect(r.calls).toBe(3);
      expect(r.vars).toEqual([
        '{"after":null}',
        '{"after":"c1"}',
        '{"after":"c2"}'
      ]);
      expect(r.file).toEqual([
        listed('COD-7'),
        listed('COD-3'),
        listed('COD-9')
      ]);
      expect(r.pages).toBe(false);
    });

    it('reads ten pages, and no more', () => {
      const pages = Array.from({ length: 10 }, (_, i) =>
        answer(`COD-${i + 1}`, i < 9 ? `c${i + 1}` : null)
      );
      const r = read(pages);
      expect(r.status).toBe(0);
      expect(r.calls).toBe(10);
      expect(r.file).toHaveLength(10);
    });

    it('fails with no file, and says so, when an 11th page is due', () => {
      const pages = Array.from({ length: 11 }, (_, i) =>
        answer(`COD-${i + 1}`, `c${i + 1}`)
      );
      const r = read(pages);
      expect(r.status).toBe(1);
      expect(r.file).toBeNull();
      expect(r.pages).toBe(false);
      expect(r.calls).toBe(10);
      expect(r.notes).toContain('warn: refine: more than 1000 open tickets');
    });

    it('fails with no file when Linear did not answer', () => {
      const r = read([null]);
      expect(r.status).toBe(1);
      expect(r.file).toBeNull();
    });

    it('fails with no file when a later page did not answer', () => {
      const r = read([answer('COD-7', 'c1'), null]);
      expect(r.status).toBe(1);
      expect(r.file).toBeNull();
      expect(r.pages).toBe(false);
    });

    it('fails with no file when the answer has no issues', () => {
      const r = read(['{"errors":[{"message":"x"}]}']);
      expect(r.status).toBe(1);
      expect(r.file).toBeNull();
    });
  });

  describe('the claude call', () => {
    const run = fn('refine_run');
    const allowed = run.slice(
      run.indexOf('--allowedTools'),
      run.indexOf(') > "$result"')
    );

    it('is read-only on Linear, with no raw gh api and no review threads', () => {
      expect(run).not.toBe('');
      expect(allowed).toContain('"$L"__RetrieveEntities');
      for (const tool of [
        'UpdateIssue',
        'CreateIssue',
        'PostComment',
        'EditComment'
      ]) {
        expect(allowed).not.toContain(tool);
      }
      expect(allowed).not.toContain('gh api');
      expect(allowed).not.toContain('gh-review.sh');
      expect(run.slice(run.indexOf('--disallowedTools'))).toContain(
        '"Bash(*force-push.sh*)"'
      );
    });

    it('writes only the out file and its taste file', () => {
      const writes = allowed.match(/"(?:Write|Edit)\([^"]*\)"/g) ?? [];
      expect(writes).toEqual([
        '"Write(/$out)"',
        '"Edit(/$out)"',
        '"Write(/$MEMORY_DIR/feedback_refine_taste.md)"',
        '"Edit(/$MEMORY_DIR/feedback_refine_taste.md)"'
      ]);
    });
  });

  describe('refine_run order', () => {
    const body = fn('refine_run');
    const before = (a: string, b: string) => {
      expect(body.indexOf(a)).toBeGreaterThan(-1);
      expect(body.indexOf(b)).toBeGreaterThan(-1);
      expect(body.indexOf(a)).toBeLessThan(body.indexOf(b));
    };

    it('reads the index and the tickets before the session starts', () => {
      before('supabase_select_checked ticket_index', 'claude_launch');
      before('refine_tickets "$HOME_DIR/refine-tickets.json"', 'claude_launch');
      before('refine_pick($index[0])', 'claude_launch');
    });

    it('filters the file to the pick before the check reads it', () => {
      before('refine-kept.json', 'agent refine-check');
      expect(body).toContain('agent refine-check "$kept"');
    });

    it('checks the file before it stores the run, the run before the index', () => {
      before('agent refine-check', 'supabase_insert_returning refinements');
      before(
        'supabase_insert_returning refinements',
        'supabase_upsert ticket_index'
      );
      before('supabase_upsert ticket_index', 'supabase_delete ticket_index');
    });

    it('deletes only with an index to name the open tickets', () => {
      expect(body).toContain(
        '[[ -n "$tickets" ]] && supabase_delete ticket_index "ticket=not.in.($tickets)"'
      );
    });
  });

  describe('a run', () => {
    // refine_run over stubs: claude prints the given result, node stands in for refine-check
    const refine = (opts: {
      result?: string;
      check?: 'pass' | 'fail';
      insert?: 'pass' | 'fail';
      upsert?: 'pass' | 'fail';
      index?: 'read' | 'fail';
      tickets?: 'read' | 'fail' | 'bad';
      telemetry?: 'on' | 'off';
      limited?: boolean;
      cap?: boolean;
      out?: 'plain' | 'symlink' | 'missing';
      outJson?: string;
      rows?: string;
    }) => {
      const t = (name: string) => join(home, `t-${name}`);
      const out = {
        plain: `print -r -- '${
          opts.outJson ?? '{}'
        }' > "$HOME_DIR/refine-out/refine-out.json"; `,
        symlink: `ln -s /etc/hostname "$HOME_DIR/refine-out/refine-out.json"; `,
        missing: ''
      }[opts.out ?? 'plain'];
      mkdirSync(join(home, 'logs'), { recursive: true });
      const result = JSON.stringify(
        opts.limited
          ? {
              is_error: true,
              api_error: 'usage_limit_reached',
              result: 'Session limit reached · resets 7:10am (UTC)',
              total_cost_usd: 0,
              num_turns: 1
            }
          : opts.cap
            ? {
                is_error: true,
                subtype: 'error_max_budget_usd',
                total_cost_usd: 5,
                num_turns: 40
              }
            : {
                result: opts.result ?? 'Done.\nREFINED 2 proposals',
                total_cost_usd: 1.2,
                num_turns: 7
              }
      );
      const rows =
        opts.rows ??
        '[{"ticket":"COD-1","title":"a"},{"ticket":"COD-2","title":"b"}]';
      const script = [
        `source "${join(dir, 'lib.sh')}"`,
        `HOME_DIR="${home}"; REPO="${home}"; LOGS="${home}/logs"; MEMORY_DIR=""`,
        `REFINE_BUDGET_USD=5; L=linear; claude_env=(runenv); LINEAR_MCP_ARGS=(); WATCH_DIR="${dir}"`,
        'runenv() { shift; "$@"; }',
        'linear_ok() { return 0; }',
        `telemetry_on() { [[ ${opts.telemetry ?? 'on'} == on ]]; }`,
        'to_main() { :; }',
        'gh_identity_or_note() { :; }',
        'telemetry_host() { print nuc; }',
        'watch_err() { :; }',
        `watch() { jq -L "${dir}" "$@"; }`,
        `note() { print -r -- "$*" >> "${t('note')}"; }`,
        `record() { print -r -- "$*" >> "${t('record')}"; }`,
        `notice() { print -r -- "$1|$2|$3" >> "${t('notice')}"; }`,
        `supabase_select_checked() { ${
          opts.index === 'fail' ? 'return 1' : `print -r -- '${rows}'`
        }; }`,
        `refine_tickets() { ${
          opts.tickets === 'fail'
            ? 'return 1'
            : opts.tickets === 'bad'
              ? 'print -r -- \'"x"\' > "$1"'
              : `print -r -- '[{"ticket":"COD-1","title":"a","priority":0,"blocks":0,"project":null,"worked":false,"updatedAt":"2026-12-20T08:00:00Z"}]' > "$1"`
        }; }`,
        `supabase_select() { print -r -- "$*" >> "${t('select')}"; case "$1" in
          review_dismissals) print -r -- '[{"finding_id":"a:COD-1:0123abcd","at":"2026-11-01T08:00:00Z","note":"fine"},{"finding_id":"zzz","at":"2026-11-02T08:00:00Z","note":null},{"finding_id":"duplicate:COD-5:ff00","at":"2026-11-03T08:00:00Z","note":"no"},{"finding_id":"done-on-main:COD-6:ee11","at":"2026-11-04T08:00:00Z","note":null},{"finding_id":"stale:COD-7:cc22","at":"2026-11-05T08:00:00Z","note":"review kind"}]' ;;
          *) print -r -- '[{"proposals":[{"id":"a:COD-1:0123abcd","ticket":"COD-1","kind":"a","key":"k","summary":"do it","evidence":["e"]}]}]' ;;
        esac; }`,
        `claude() { print -r -- "$*" >> "${t('claude')}"; ${out}print -r -- '${result}'; ${opts.limited || opts.cap ? 'return 1' : 'return 0'}; }`,
        `supabase_insert_returning() { print -r -- "$1|$2" >> "${t('insert')}"; ${
          opts.insert === 'fail' ? 'return 1' : 'print -r -- \'[{"id":42}]\''
        }; }`,
        `supabase_upsert() { print -r -- "$1|$2|$4|$5|$3" >> "${t('upsert')}"; ${
          opts.upsert === 'fail' ? 'return 1' : 'return 0'
        }; }`,
        `supabase_delete() { print -r -- "$1|$2" >> "${t('delete')}"; }`,
        `node() { print -r -- "$*" >> "${t('node')}"; ${
          opts.check === 'fail'
            ? 'print -r -- \'{"ok":false,"error":{"message":"failed: ticket COD-9 was not read"}}\'; return 1'
            : 'print -r -- \'{"ok":true,"result":{"refinement":{"host":"nuc","read":["COD-1"],"proposals":[{"id":"a"},{"id":"b"}],"tickets":2},"index":[{"ticket":"COD-1","title":"a"},{"ticket":"COD-2","title":"b"}]}}\''
        }; }`,
        fn('run_outcome'),
        fn('refine_hold'),
        fn('refine_run'),
        'usage_hold() { return 1; }',
        'refine_run'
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
        upserts: lines('upsert'),
        deletes: lines('delete'),
        records: lines('record'),
        nodes: lines('node'),
        selects: lines('select'),
        notices: lines('notice'),
        claudes: lines('claude'),
        notes: lines('note')
      };
    };
    const file = (name: string) =>
      existsSync(join(home, name))
        ? readFileSync(join(home, name), 'utf8').trim()
        : null;
    // The hold is 6 hours from now
    const expectHeld = () => {
      const until = Number(file('refine-held-until'));
      const now = Date.now() / 1000;
      expect(until).toBeGreaterThan(now + 6 * 3600 - 60);
      expect(until).toBeLessThanOrEqual(now + 6 * 3600 + 1);
    };

    it('stores the run, then the index with its id, then drops closed tickets', () => {
      const r = refine({});
      expect(r.stderr).toBe('');
      expect(r.nodes).toHaveLength(1);
      expect(r.nodes[0]).toMatch(
        /refine-check \S*\/refine-kept\.json --tickets \S*\/refine-tickets\.json --previous \S*\/refine-index\.json --host nuc --cost 1\.2 --model opus --json$/
      );
      expect(r.inserts).toEqual([
        expect.stringMatching(/^refinements\|\{"host":"nuc"/)
      ]);
      expect(r.upserts).toHaveLength(1);
      expect(r.upserts[0]).toMatch(/^ticket_index\|ticket\|merge\|strict\|/);
      expect(r.upserts[0]).toContain('"refinement":42');
      expect(r.deletes).toEqual(['ticket_index|ticket=not.in.(COD-1,COD-2)']);
      expect(r.records).toEqual([
        expect.stringMatching(/^nothing {2}refine: 2 proposal\(s\)/)
      ]);
      expect(r.notices).toEqual([
        'info|refine|Refinement: 2 proposal(s), 1 tickets read'
      ]);
      expect(file('refine-ran-on')).toBe(day(0));
      expect(file('refine-in.json')).toBe('{}');
      expect(JSON.parse(file('refine-kept.json') ?? '')).toEqual({
        read: [],
        proposals: []
      });
      expect(r.notes.at(-1)).toBe('refine: 2 proposal(s), 1 read');
      expect(existsSync(join(home, 'refine-out', 'refine-out.json'))).toBe(
        false
      );
    });

    it('picks from the tickets and the index, and hands the session the files', () => {
      const r = refine({});
      expect(r.claudes[0]).toContain(
        `/refine-backlog memory=none tickets=${home}/refine-tickets.json pick=${home}/refine-pick.json dismissed=${home}/refine-dismissed.json out=`
      );
      expect(JSON.parse(file('refine-pick.json') ?? '')).toEqual(['COD-1']);
    });

    it('hands over 90 days of dismissals, each with the proposal it names', () => {
      const r = refine({});
      expect(r.selects[0]).toMatch(
        /^review_dismissals at=gte\.\d{4}-\d\d-\d\d/
      );
      expect(r.selects[1]).toMatch(
        /^refinements at=gte\.[\d-]+&select=proposals$/
      );
      expect(JSON.parse(file('refine-dismissed.json') ?? '')).toEqual([
        {
          finding_id: 'a:COD-1:0123abcd',
          at: '2026-11-01T08:00:00Z',
          note: 'fine',
          ticket: 'COD-1',
          kind: 'a',
          key: 'k',
          summary: 'do it'
        },
        // Its proposal is no longer stored, so it goes bare: a drift kind
        {
          finding_id: 'duplicate:COD-5:ff00',
          at: '2026-11-03T08:00:00Z',
          note: 'no'
        },
        {
          finding_id: 'done-on-main:COD-6:ee11',
          at: '2026-11-04T08:00:00Z',
          note: null
        }
      ]);
    });

    it('does nothing without telemetry', () => {
      const r = refine({ telemetry: 'off' });
      expect(r.claudes).toEqual([]);
      expect(r.notes).toEqual(['refine: no telemetry']);
      expect(file('refine-ran-on')).toBeNull();
    });

    it('puts the stamp back and starts no session when the index was not read', () => {
      const r = refine({ index: 'fail' });
      expect(r.claudes).toEqual([]);
      expect(r.records).toEqual(['warn  refine: index not read']);
      expect(file('refine-ran-on')).toBeNull();
      expectHeld();
    });

    it('puts the stamp back and starts no session when the tickets were not read', () => {
      const r = refine({ tickets: 'fail' });
      expect(r.claudes).toEqual([]);
      expect(r.records).toEqual(['warn  refine: tickets not read']);
      expect(file('refine-ran-on')).toBeNull();
      expectHeld();
    });

    it('puts the stamp back and holds when there is no pick', () => {
      const r = refine({ tickets: 'bad' });
      expect(r.claudes).toEqual([]);
      expect(r.records).toEqual(['warn  refine: no pick']);
      expect(file('refine-ran-on')).toBeNull();
      expectHeld();
    });

    it('ends an earlier hold once the session starts', () => {
      writeFileSync(join(home, 'refine-held-until'), '1\n');
      const r = refine({});
      expect(r.claudes).toHaveLength(1);
      expect(file('refine-held-until')).toBeNull();
    });

    it('keeps the index when the run is not stored', () => {
      const r = refine({ insert: 'fail' });
      expect(r.upserts).toEqual([]);
      expect(r.deletes).toEqual([]);
      expect(r.records).toEqual(['warn  refine: not stored']);
    });

    it('takes the run row back when the index is not stored', () => {
      const r = refine({ upsert: 'fail' });
      expect(r.deletes).toEqual(['refinements|id=eq.42']);
      expect(r.records).toEqual(['warn  refine: index not stored']);
    });

    it('stores nothing and warns when the check fails', () => {
      const r = refine({ check: 'fail' });
      expect(r.inserts).toEqual([]);
      expect(r.records).toEqual(['warn  refine: ticket COD-9 was not read']);
    });

    it.each(['symlink', 'missing'] as const)(
      'stores nothing and warns when the out file is %s',
      (out) => {
        const r = refine({ out });
        expect(r.nodes).toEqual([]);
        expect(r.inserts).toEqual([]);
        expect(r.records).toEqual([
          'warn  refine: the out file is not a plain file'
        ]);
      }
    );

    it('stores nothing and warns on a failed: verdict or none', () => {
      const failed = refine({ result: 'failed: no tickets to read' });
      expect(failed.inserts).toEqual([]);
      expect(failed.records[0]).toMatch(/^warn {2}refine: no tickets to read/);
      const none = refine({ result: 'all done' });
      expect(none.inserts).toEqual([]);
      expect(none.records.at(-1)).toMatch(/^warn {2}refine: no verdict/);
    });

    it('puts the stamp back after a limit', () => {
      const r = refine({ limited: true });
      expect(r.inserts).toEqual([]);
      expect(file('refine-ran-on')).toBeNull();
      expect(file('refine-held-until')).toBeNull();
    });

    describe('the pick filter', () => {
      const out = JSON.stringify({
        read: [{ ticket: 'COD-1' }, { ticket: 'COD-9' }],
        proposals: [
          { ticket: 'COD-1', kind: 'no-done', key: 'scope' },
          { ticket: 'COD-1', kind: 'duplicate', key: 'COD-1', target: 'COD-1' },
          {
            ticket: 'COD-1',
            kind: 'duplicate',
            key: 'COD-77',
            target: 'COD-77'
          },
          { ticket: 'COD-9', kind: 'no-done', key: 'scope' }
        ]
      });

      it('keeps the picked reads and the proposals on them with an open target', () => {
        const r = refine({ outJson: out });
        expect(JSON.parse(file('refine-kept.json') ?? '')).toEqual({
          read: [{ ticket: 'COD-1' }],
          proposals: [
            { ticket: 'COD-1', kind: 'no-done', key: 'scope' },
            {
              ticket: 'COD-1',
              kind: 'duplicate',
              key: 'COD-1',
              target: 'COD-1'
            }
          ]
        });
        expect(r.notes).toContain(
          'refine: dropped 1 read, 2 proposal(s) outside the pick'
        );
        expect(r.inserts).toHaveLength(1);
      });

      it('says nothing when nothing was dropped', () => {
        const r = refine({});
        expect(r.notes.join('\n')).not.toContain('dropped');
      });

      it('stores nothing and warns when the filter fails', () => {
        const r = refine({ outJson: '[]' });
        expect(r.nodes).toEqual([]);
        expect(r.inserts).toEqual([]);
        expect(r.records).toEqual([
          'warn  refine: the out file could not be filtered'
        ]);
      });
    });

    describe('a run stopped at its budget', () => {
      it('stores the file it wrote, and says it was capped', () => {
        const r = refine({ cap: true });
        expect(r.inserts).toHaveLength(1);
        expect(r.upserts).toHaveLength(1);
        expect(r.notes).toContain(
          'refine: stopped at the budget, stored what it wrote (2 proposal(s), 1 read)'
        );
        expect(r.records[0]).toMatch(
          /^cap {2}refine: stopped at the \$5 budget/
        );
        expect(r.records[1]).toMatch(
          /^nothing {2}refine: stopped at the budget, stored what it wrote \(2 proposal\(s\)\)/
        );
        expect(r.notices[0]).toMatch(/^urgent\|scheduler\|.*hit the \$5 cap/);
        expect(r.notices).toContain(
          'info|refine|Refinement stopped at the budget: 2 proposal(s), 1 tickets read'
        );
        expect(file('refine-ran-on')).toBe(day(0));
      });

      it('stores nothing without a file', () => {
        const r = refine({ cap: true, out: 'missing' });
        expect(r.inserts).toEqual([]);
        expect(r.records).toHaveLength(1);
        expect(r.records[0]).toMatch(/^cap /);
      });

      it('does not trust a symlink in place of the file', () => {
        const r = refine({ cap: true, out: 'symlink' });
        expect(r.inserts).toEqual([]);
        expect(r.records.at(-1)).toBe(
          'warn  refine: the out file is not a plain file'
        );
      });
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

describe('run.sh suggest session', () => {
  const fn = (name: string) =>
    `${DAILY}\n${SCRIPT}`.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  // The lane quotas and the per-run cap run.sh reads from the environment, shared by the gate and suggest_next
  type Quotas = {
    desk?: string;
    admin?: string;
    site?: string;
    code?: string;
    perRun?: string;
  };
  const quotas = (q: Quotas = {}) =>
    [
      `SUGGEST_DESK="${q.desk ?? '5'}"`,
      `SUGGEST_ADMIN="${q.admin ?? '5'}"`,
      `SUGGEST_SITE="${q.site ?? '5'}"`,
      `SUGGEST_CODE="${q.code ?? '5'}"`,
      `SUGGEST_PER_RUN="${q.perRun ?? '8'}"`
    ].join('; ');
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'suggest-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';

  const idea = (id: string, ...labels: string[]) => ({
    identifier: id,
    labels: { nodes: labels.map((name) => ({ name })) }
  });

  describe('the gate', () => {
    // Runs suggest_gate against a stubbed Linear answer, with no stamp and past the hour
    const gate = (nodes: unknown[], q: Quotas = {}) => {
      writeFileSync(
        join(root, 'ideas.json'),
        JSON.stringify({
          data: { issues: { nodes, pageInfo: { hasNextPage: false } } }
        })
      );
      return spawnSync(
        'zsh',
        [
          '-c',
          [
            `ROOT="${root}"; HOME_DIR="${root}"; SUGGEST_DAYS=1; SUGGEST_HOUR=0; IDEAS=q`,
            'linear() { cat "$ROOT/ideas.json"; }',
            'page_check() { :; }',
            quotas(q),
            fn('stamp_age'),
            fn('suggest_quotas'),
            fn('suggest_gate_pre'),
            fn('suggest_gate'),
            'suggest_gate'
          ].join('\n')
        ],
        { encoding: 'utf8' }
      ).stdout.trim();
    };

    // n undecided ideas in a lane
    const lane = (name: string, n: number, ...more: string[]) =>
      Array.from({ length: n }, (_, i) =>
        idea(`COD-${name}${i}`, 'agent-idea', `idea:${name}`, ...more)
      );

    it('wants every lane to its quota when nothing is open', () => {
      expect(gate([], { perRun: '20' })).toBe(
        'due (want desk:5,admin:5,site:5,code:5; open desk:0,admin:0,site:0,code:0)'
      );
    });

    it('counts the open ideas per lane label', () => {
      expect(
        gate([...lane('desk', 2), ...lane('admin', 4), ...lane('code', 1)], {
          perRun: '20'
        })
      ).toBe(
        'due (want desk:3,admin:1,site:5,code:4; open desk:2,admin:4,site:0,code:1)'
      );
    });

    it('counts an idea without a lane label against no lane', () => {
      expect(
        gate([idea('COD-1', 'agent-idea'), idea('COD-2', 'agent-idea', 'x')], {
          perRun: '20'
        })
      ).toBe(
        'due (want desk:5,admin:5,site:5,code:5; open desk:0,admin:0,site:0,code:0)'
      );
    });

    it('does not count an idea the queue has taken up', () => {
      const taken = [
        'ready',
        'planned',
        'working',
        'needs-input',
        'review'
      ].map((label, i) =>
        idea(`COD-${i + 10}`, 'agent-idea', 'idea:desk', `agent:${label}`)
      );
      expect(gate([...lane('desk', 2), ...taken], { perRun: '20' })).toBe(
        'due (want desk:3,admin:5,site:5,code:5; open desk:2,admin:0,site:0,code:0)'
      );
    });

    it('shares the per-run cap out emptiest lane first, ties in lane order', () => {
      // admin is emptiest, then desk and code tie on 1 and desk goes first, then site
      expect(
        gate([...lane('desk', 1), ...lane('code', 1), ...lane('site', 3)], {
          perRun: '9'
        })
      ).toBe(
        'due (want desk:4,admin:5,site:0,code:0; open desk:1,admin:0,site:3,code:1)'
      );
      expect(
        gate([...lane('desk', 1), ...lane('code', 1), ...lane('site', 3)], {
          perRun: '12'
        })
      ).toBe(
        'due (want desk:4,admin:5,site:0,code:3; open desk:1,admin:0,site:3,code:1)'
      );
    });

    it('lets a lane take its whole want before the next one starts', () => {
      expect(gate([], { perRun: '7' })).toBe(
        'due (want desk:5,admin:2,site:0,code:0; open desk:0,admin:0,site:0,code:0)'
      );
    });

    it('skips the day when every lane is full', () => {
      expect(
        gate([
          ...lane('desk', 5),
          ...lane('admin', 6),
          ...lane('site', 5),
          ...lane('code', 5)
        ])
      ).toBe('skipped, every lane full (open desk:5,admin:6,site:5,code:5)');
    });

    it('wants nothing from a lane with quota 0', () => {
      expect(gate([], { site: '0', perRun: '20' })).toBe(
        'due (want desk:5,admin:5,site:0,code:5; open desk:0,admin:0,site:0,code:0)'
      );
      // Ideas in the lane that is off do not make the others full
      expect(
        gate(
          [
            ...lane('desk', 5),
            ...lane('admin', 5),
            ...lane('code', 5),
            ...lane('site', 2)
          ],
          { site: '0' }
        )
      ).toBe('skipped, every lane full (open desk:5,admin:5,site:2,code:5)');
    });

    it('treats a quota that is not a number as 0', () => {
      expect(gate([], { desk: 'lots', perRun: '20' })).toBe(
        'due (want desk:0,admin:5,site:5,code:5; open desk:0,admin:0,site:0,code:0)'
      );
    });

    it('is off when every lane quota is 0', () => {
      expect(gate([], { desk: '0', admin: '0', site: '0', code: '0' })).toBe(
        'off'
      );
    });

    it('is off when the per-run cap is 0', () => {
      expect(gate([], { perRun: '0' })).toBe('off');
      expect(gate([], { perRun: '00' })).toBe('off');
    });
  });

  describe('suggest_next', () => {
    const day = (daysAgo: number) => {
      const d = new Date(Date.now() - daysAgo * 86_400_000);
      return [
        d.getFullYear(),
        String(d.getMonth() + 1).padStart(2, '0'),
        String(d.getDate()).padStart(2, '0')
      ].join('-');
    };

    // A cache line's stamp, `YYYY-MM-DD HH:MM`, as it was `minutes` ago
    const at = (minutes: number) => {
      const d = new Date(Date.now() - minutes * 60_000);
      const p = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    };

    // The stamp and the cached gate are files in the queue home; none is written unless given
    const run = (
      env: { days?: string; hour: string; quotas?: Quotas },
      files: { stamp?: string; gate?: string },
      call: string
    ) => {
      if (files.stamp)
        writeFileSync(join(root, 'suggest-ran-on'), `${files.stamp}\n`);
      if (files.gate)
        writeFileSync(join(root, 'suggest-gate'), `${files.gate}\n`);
      return spawnSync(
        'zsh',
        [
          '-c',
          [
            `HOME_DIR="${root}"`,
            `SUGGEST_DAYS="${env.days ?? '1'}"`,
            `SUGGEST_HOUR="${env.hour}"`,
            quotas(env.quotas),
            // Past the pre-Linear checks the gate would ask Linear: here it never answers
            'linear() { return 1; }',
            'page_check() { :; }',
            'IDEAS=q',
            fn('stamp_age'),
            fn('suggest_quotas'),
            fn('suggest_gate_pre'),
            fn('suggest_gate'),
            fn('suggest_next'),
            call
          ].join('\n')
        ],
        { encoding: 'utf8' }
      ).stdout.trim();
    };
    const next = (
      env: { days?: string; hour: string; quotas?: Quotas },
      files: { stamp?: string; gate?: string } = {}
    ) => JSON.parse(run(env, files, 'suggest_next')) as Record<string, unknown>;

    // The gate's cached text for a read, and the lanes suggest_next reads out of it
    const DUE =
      'due (want desk:3,admin:1,site:0,code:0; open desk:2,admin:4,site:5,code:5)';
    const FULL = 'skipped, every lane full (open desk:5,admin:6,site:5,code:5)';
    const lanes = (open: number[], quota = [5, 5, 5, 5]) =>
      ['desk', 'admin', 'site', 'code'].map((name, i) => ({
        lane: name,
        open: open[i],
        quota: quota[i]
      }));

    it('is off without a date when the interval is 0 or not a number', () => {
      const off = {
        state: 'off',
        next: null,
        hour: 6,
        open: null,
        cards: null,
        lanes: null,
        text: 'off'
      };
      expect(next({ days: '0', hour: '6' })).toEqual(off);
      expect(next({ days: 'daily', hour: '6' })).toEqual(off);
    });

    it('is off when every lane quota is 0', () => {
      expect(
        next({
          hour: '6',
          quotas: { desk: '0', admin: '0', site: '0', code: '0' }
        })
      ).toMatchObject({ state: 'off', next: null, text: 'off' });
    });

    it('is done until tomorrow after a run today', () => {
      expect(
        next({ hour: '0' }, { stamp: day(0), gate: `${day(0)} · ${DUE}` })
      ).toEqual({
        state: 'done',
        next: day(-1),
        hour: 0,
        open: null,
        cards: null,
        lanes: null,
        text: 'done today'
      });
    });

    it('is skipped for the day when the cached gate skipped, with no new cards', () => {
      expect(
        next({ hour: '0' }, { stamp: day(0), gate: `${day(0)} · ${FULL}` })
      ).toEqual({
        state: 'skipped',
        next: day(-1),
        hour: 0,
        open: 21,
        cards: 0,
        lanes: lanes([5, 6, 5, 5]),
        text: FULL
      });
    });

    it('is done, not skipped, when the cached skip is from an earlier day', () => {
      expect(
        next({ hour: '0' }, { stamp: day(0), gate: `${day(1)} · ${FULL}` })
      ).toMatchObject({ state: 'done', open: null, cards: null, lanes: null });
    });

    it('counts the stamp date plus the interval when it is more than a day', () => {
      expect(next({ days: '3', hour: '0' }, { stamp: day(1) })).toMatchObject({
        state: 'done',
        next: day(-2),
        open: null,
        cards: null,
        lanes: null
      });
    });

    it('is early today before the hour', () => {
      expect(next({ hour: '24' }, { gate: `${at(0)} · ${DUE}` })).toEqual({
        state: 'early',
        next: day(0),
        hour: 24,
        open: 16,
        cards: 4,
        lanes: lanes([2, 4, 5, 5]),
        text: 'not before 24:00'
      });
    });

    it('takes no lanes from an early cache with a malformed want part', () => {
      expect(
        next(
          { hour: '24' },
          {
            gate: `${at(0)} · due (want desk:3; open desk:2,admin:4,site:5,code:5)`
          }
        )
      ).toMatchObject({ state: 'early', open: null, cards: null, lanes: null });
    });

    it('takes no lanes from a read made on an earlier day', () => {
      expect(
        next({ hour: '24' }, { gate: `${day(1)} · ${DUE}` })
      ).toMatchObject({ state: 'early', open: null, cards: null, lanes: null });
      expect(next({ hour: '0' }, { gate: `${day(1)} 06:00 · ${DUE}` })).toEqual(
        {
          state: 'due',
          next: day(0),
          hour: 0,
          open: null,
          cards: null,
          lanes: null,
          text: 'due'
        }
      );
    });

    it('keeps the skip until the next run when the interval is longer than a day', () => {
      expect(
        next(
          { days: '7', hour: '0' },
          { stamp: day(1), gate: `${day(1)} 06:00 · ${FULL}` }
        )
      ).toEqual({
        state: 'skipped',
        next: day(-6),
        hour: 0,
        open: 21,
        cards: 0,
        lanes: lanes([5, 6, 5, 5]),
        text: FULL
      });
    });

    it('reads the quota of each lane from the config', () => {
      expect(
        next(
          { hour: '0', quotas: { desk: '2', site: '0' } },
          { gate: `${day(0)} · ${DUE}` }
        )
      ).toMatchObject({ lanes: lanes([2, 4, 5, 5], [2, 5, 0, 5]) });
    });

    it('has no lanes from a skip cached before the lanes', () => {
      expect(
        next(
          { hour: '0' },
          { stamp: day(0), gate: `${day(0)} · skipped, 5 ideas open` }
        )
      ).toMatchObject({
        state: 'skipped',
        open: null,
        cards: null,
        lanes: null
      });
    });

    it('agrees with the gate on the states that need no Linear', () => {
      const states = [
        { env: { days: '0', hour: '0' }, files: {}, text: 'off' },
        {
          env: { hour: '0' },
          files: { stamp: day(0) },
          text: 'done today'
        },
        { env: { hour: '24' }, files: {}, text: 'not before 24:00' }
      ];
      for (const { env, files, text } of states) {
        expect(run(env, files, 'suggest_gate')).toBe(text);
        expect(next(env, files)).toMatchObject({ text });
        rmSync(join(root, 'suggest-ran-on'), { force: true });
      }
    });

    it('is due today past the hour with the cached lanes', () => {
      expect(
        next({ hour: '0' }, { stamp: day(2), gate: `${day(0)} · ${DUE}` })
      ).toEqual({
        state: 'due',
        next: day(0),
        hour: 0,
        open: 16,
        cards: 4,
        lanes: lanes([2, 4, 5, 5]),
        text: DUE
      });
    });

    it('is due without lanes before any read', () => {
      expect(next({ hour: '0' })).toEqual({
        state: 'due',
        next: day(0),
        hour: 0,
        open: null,
        cards: null,
        lanes: null,
        text: 'due'
      });
    });

    it('is unavailable when Linear did not answer a moment ago', () => {
      expect(
        next(
          { hour: '0' },
          { gate: `${at(5)} · unavailable, Linear did not answer` }
        )
      ).toEqual({
        state: 'unavailable',
        next: day(0),
        hour: 0,
        open: null,
        cards: null,
        lanes: null,
        text: 'unavailable, Linear did not answer'
      });
    });

    it('is cached by the idle tick only from a read of Linear, never on --check', () => {
      expect(SCRIPT).toContain(
        `! $check && [[ "$gate" == (due*|skipped*|unavailable*) ]] && print -r -- "$(date '+%F %H:%M') · $gate" > "$HOME_DIR/suggest-gate"`
      );
    });

    it('ignores an unavailable read from an earlier day', () => {
      expect(
        next(
          { hour: '0' },
          { gate: `${day(1)} · unavailable, Linear did not answer` }
        )
      ).toMatchObject({ state: 'due', text: 'due' });
    });

    it('ignores an unavailable read older than 30 minutes', () => {
      expect(
        next(
          { hour: '0' },
          { gate: `${at(31)} · unavailable, Linear did not answer` }
        )
      ).toEqual({
        state: 'due',
        next: day(0),
        hour: 0,
        open: null,
        cards: null,
        lanes: null,
        text: 'due'
      });
    });
  });

  describe('the claude call', () => {
    const run = fn('suggest_run');
    const allowed = run.slice(
      run.indexOf('--allowedTools'),
      run.indexOf(') > "$result"')
    );

    it('gets the lane want, the reel directory, memory and runs', () => {
      expect(run).toContain(
        '-p "/suggest-improvement want=$want reel=$reel memory=${MEMORY_DIR:-none} runs=$RUNS"'
      );
    });

    it('writes only the taste file and the reel directory', () => {
      const writes = allowed.match(/"(?:Write|Edit)\([^"]*\)"/g) ?? [];
      expect(writes).toEqual([
        '"Write(/$MEMORY_DIR/feedback_suggestion_taste.md)"',
        '"Edit(/$MEMORY_DIR/feedback_suggestion_taste.md)"',
        '"Write(/$reel/**)"',
        '"Edit(/$reel/**)"'
      ]);
    });

    it('may run shots only as the render of its own reel', () => {
      const shots = allowed.match(/"Bash\([^"]*agent shots[^"]*\)"/g) ?? [];
      expect(shots).toEqual([
        '"Bash(node tools/cdwr/bin/cdwr.mjs agent shots --reel $reel --render --yes --json)"'
      ]);
    });

    it('puts the reel in the queue group in the container', () => {
      expect(run).toContain(
        '[[ "${AGENT_QUEUE_HOST:-}" == container ]] && reel="$HOME_DIR/reels/${${log:t}%-suggest.log}"'
      );
      expect(run).toContain('reel="$(mktemp -d "$reel.XXXXXX")"');
      expect(run).toContain('chmod 2770 "$reel"');
    });
  });

  describe('with_deadline', () => {
    const deadline = (secs: number, cmd: string) =>
      spawnSync(
        'zsh',
        [
          '-c',
          [
            `HOME_DIR="${root}"`,
            fn('with_deadline'),
            `with_deadline ${secs} t ${cmd} </dev/null; print -r -- "rc=$?"`
          ].join('\n')
        ],
        { encoding: 'utf8' }
      );

    it('passes the exit status of a command that finishes in time', () => {
      expect(deadline(30, 'true').stdout.trim()).toBe('rc=0');
      expect(deadline(30, 'false').stdout.trim()).toBe('rc=1');
    });

    it('fails a command that outlasts the deadline, and leaves no flag', () => {
      const started = Date.now();
      expect(deadline(1, 'sleep 20').stdout.trim()).toBe('rc=1');
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(existsSync(join(root, 't-timeout'))).toBe(false);
    });

    const alive = (file: string) => {
      const pid = Number(readFileSync(join(root, file), 'utf8').trim());
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };

    it('kills a grandchild with the rest of the process group at the deadline', () => {
      const r = deadline(
        1,
        `zsh -c 'sleep 33 & print $! > ${root}/gc; sleep 33; wait'`
      );
      expect(r.stdout.trim()).toBe('rc=1');
      expect(alive('gc')).toBe(false);
    });

    it('kills a command that ignores TERM, ten seconds later', () => {
      const started = Date.now();
      const r = deadline(
        1,
        `perl -e '$SIG{TERM}="IGNORE"; open F, ">${root}/stubborn"; print F $$; close F; sleep 34'`
      );
      expect(r.stdout.trim()).toBe('rc=1');
      expect(Date.now() - started).toBeGreaterThanOrEqual(9_000);
      expect(alive('stubborn')).toBe(false);
    }, 30_000);
  });

  describe('the verdicts', () => {
    type Made = [id: string, title: string];

    // Runs suggest_run with a claude that prints `result`, a Linear that lists `made` (or fails),
    // a pnpm that exits `pnpmRc` and a cdwr.mjs that prints `storeOut` and exits `shotsRc`
    const suggest = (
      result: string | undefined,
      opts: {
        made?: Made[] | 'fail';
        tele?: boolean;
        reel?: boolean;
        shotsRc?: number;
        storeOut?: string;
        pnpmRc?: number;
        rc?: number;
        subtype?: string;
        host?: string;
        want?: string;
        plant?: string;
      } = {}
    ) => {
      const repo = join(root, 'repo');
      mkdirSync(join(repo, 'tools/cdwr/bin'), { recursive: true });
      writeFileSync(
        join(repo, 'tools/cdwr/bin/cdwr.mjs'),
        `import { appendFileSync } from 'node:fs';\nappendFileSync('${root}/shots', process.argv.slice(2).join(' ') + '\\n');\nappendFileSync('${root}/store-env', (process.env.AGENT_SUPABASE_URL ?? '') + ' ' + (process.env.AGENT_SUPABASE_SERVICE_KEY ?? '') + '\\n');\n${
          opts.storeOut === undefined
            ? ''
            : `console.log(${JSON.stringify(opts.storeOut)});\n`
        }process.exit(${opts.shotsRc ?? 0});\n`
      );
      writeFileSync(
        join(root, 'claude'),
        `#!/bin/sh\ncat "${root}/result.json"\nexit ${opts.rc ?? 0}\n`
      );
      chmodSync(join(root, 'claude'), 0o755);
      writeFileSync(
        join(root, 'result.json'),
        JSON.stringify({
          result,
          subtype: opts.subtype,
          total_cost_usd: 1.5,
          num_turns: 7
        })
      );
      const made = opts.made ?? 'fail';
      if (made !== 'fail') {
        // Listed newest first, so the sort by creation time is what puts them in order
        writeFileSync(
          join(root, 'made.json'),
          JSON.stringify({
            data: {
              issues: {
                nodes: made
                  .map(([identifier, title], i) => ({
                    identifier,
                    title,
                    createdAt: `2026-12-20T08:0${i + 1}:00.000Z`
                  }))
                  .reverse()
              }
            }
          })
        );
      }
      const logs = join(root, 'logs');
      mkdirSync(logs);
      // A link at the old predictable name, for this minute and the next
      for (const plus of opts.plant ? [0, 1] : []) {
        const t = new Date(Date.now() + plus * 60_000);
        const p = (n: number) => String(n).padStart(2, '0');
        symlinkSync(
          opts.plant ?? '',
          join(
            logs,
            `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}_${p(t.getHours())}${p(t.getMinutes())}-reel`
          )
        );
      }
      const script = [
        `ROOT="${root}"; HOME_DIR="${root}"; LOGS="${logs}"; REPO="${repo}"; RUNS=r; L=L; SUGGEST_BUDGET_USD=10; AGENT_QUEUE_HOST="${opts.host ?? ''}"; IDEAS_MADE=q`,
        'claude_env=(env); claude_launch=("$ROOT/claude"); LINEAR_MCP_ARGS=()',
        `AGENT_SUPABASE_URL=https://db.test; AGENT_SUPABASE_SERVICE_KEY=svc-key`,
        `note() { print -r -- "$*" >> "$ROOT/notes"; }`,
        `record() { print -r -- "$*" >> "$ROOT/records"; }`,
        `notice() { print -r -- "$*" >> "$ROOT/notices"; }`,
        `suggested_line() { print -r -- "$*" > "$ROOT/line"; }`,
        'linear_ok() { true; }; to_main() { :; }; gh_identity_or_note() { :; }; limit_hold() { return 1; }',
        // The Linear answer is the file, or a failure without it
        'linear() { print -r -- "$1|$2" >> "$ROOT/linear"; [[ -e "$ROOT/made.json" ]] || return 1; cat "$ROOT/made.json"; }',
        `telemetry_on() { ${opts.tele === false ? 'return 1' : 'true'}; }`,
        // The reel directory is made by suggest_run; the session writes reel.json into it
        opts.reel === false
          ? ''
          : 'mktemp() { local d; d="$(command mktemp "$@")" || return 1; print -r -- "{}" > "$d/reel.json"; print -r -- "$d"; }',
        fn('with_deadline'),
        fn('run_outcome'),
        fn('suggest_run'),
        'usage_hold() { return 1; }',
        `suggest_run ${opts.want ?? 'desk:2,admin:1,site:0,code:0'}`
      ].join('\n');
      // with_deadline runs executables, so pnpm is one, found first on the PATH
      const bin = join(root, 'bin');
      mkdirSync(bin, { recursive: true });
      writeFileSync(
        join(bin, 'pnpm'),
        `#!/bin/sh\necho "$*" >> "${root}/pnpm"\nexit ${opts.pnpmRc ?? 0}\n`
      );
      chmodSync(join(bin, 'pnpm'), 0o755);
      return spawnSync('zsh', ['-c', script], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${bin}:${process.env['PATH'] ?? ''}` }
      });
    };

    const THREE: Made[] = [
      ['COD-1', 'First idea'],
      ['COD-2', 'Second idea'],
      ['COD-3', 'Third idea']
    ];
    const THREE_LINES = [
      '```',
      'SUGGESTED COD-1 First idea',
      '',
      '  SUGGESTED COD-2 Second idea  ',
      'SUGGESTED COD-3 Third idea',
      '```'
    ].join('\n');

    // The ids of the one store call, order aside
    const storedTickets = () =>
      (/--tickets (\S+) --yes/.exec(read('shots'))?.[1] ?? '')
        .split(',')
        .sort();

    it('records one row per ticket Linear lists, in creation order, the cost once, and one notice', () => {
      const r = suggest(THREE_LINES, { made: THREE });
      expect(r.status).toBe(0);
      expect(read('records').trim().split('\n')).toEqual([
        'suggested COD-1 First idea · $1.50 in 7 turns',
        'suggested COD-2 Second idea',
        'suggested COD-3 Third idea'
      ]);
      expect(read('notices')).toBe(
        'action suggest Agent reel: 3 ideas. Accept with agent:ready, or cancel with one word. waiting\n'
      );
      expect(read('line')).toBe('3 ideas\n');
    });

    it('asks Linear for the tickets made since the run started', () => {
      suggest('anything', { made: THREE });
      expect(read('linear')).toMatch(
        /^q\|\{"since":"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ"\}\n$/
      );
    });

    it('takes the tickets from Linear, not from the lines the session wrote', () => {
      suggest('SUGGESTED COD-9 Made up', { made: THREE });
      expect(read('records')).not.toContain('COD-9');
      expect(read('records')).toContain('suggested COD-2 Second idea');
    });

    it('records the tickets of a capped run that left no result text', () => {
      suggest(undefined, {
        made: THREE.slice(0, 2),
        rc: 1,
        subtype: 'error_max_budget_usd'
      });
      expect(read('records')).toContain(
        'suggested COD-1 First idea · $1.50 in 7 turns'
      );
      expect(read('records')).toContain('suggested COD-2 Second idea');
      expect(storedTickets()).toEqual(['COD-1', 'COD-2']);
      expect(read('line')).toBe('2 ideas, then stopped at the budget\n');
    });

    it('stores the reel in its own shell, with exactly the listed tickets', () => {
      suggest(THREE_LINES, { made: THREE });
      expect(read('shots')).toMatch(
        /^agent shots --reel \S+-reel\.\w{6} --store --tickets \S+ --yes --json\n$/
      );
      expect(storedTickets()).toEqual(['COD-1', 'COD-2', 'COD-3']);
    });

    it('stores a ticket Linear lists once, and none the session only named', () => {
      suggest('SUGGESTED COD-9 Made up', {
        made: [...THREE, ['COD-2', 'Second idea']]
      });
      expect(storedTickets()).toEqual(['COD-1', 'COD-2', 'COD-3']);
    });

    it('hands the store the Supabase url and key on its command line', () => {
      suggest(THREE_LINES, { made: THREE });
      expect(read('store-env')).toBe('https://db.test svc-key\n');
    });

    it('records and stores at most the lanes want, the oldest first', () => {
      suggest('x', {
        made: [...THREE, ['COD-4', 'Fourth idea']],
        want: 'desk:1,admin:0,site:1,code:0'
      });
      expect(read('records').trim().split('\n')).toEqual([
        'suggested COD-1 First idea · $1.50 in 7 turns',
        'suggested COD-2 Second idea'
      ]);
      expect(storedTickets()).toEqual(['COD-1', 'COD-2']);
      expect(read('line')).toBe('2 ideas\n');
    });

    it('does not follow a symlink planted at the old reel name', () => {
      const target = join(root, 'victim');
      mkdirSync(target, { mode: 0o755 });
      chmodSync(target, 0o755);
      suggest(THREE_LINES, { made: THREE, plant: target });
      expect(statSync(target).mode & 0o7777).toBe(0o755);
      expect(readdirSync(target)).toEqual([]);
      const reel = reels()[0] ?? '';
      expect(reel).not.toBe('');
      const info = lstatSync(join(root, 'logs', reel));
      expect(info.isDirectory()).toBe(true);
      expect(info.isSymbolicLink()).toBe(false);
      expect(statSync(join(root, 'logs', reel)).mode & 0o7777).toBe(0o2770);
    });

    it('keeps the store output beside the log', () => {
      suggest(THREE_LINES, {
        made: THREE,
        storeOut: '{"ok":true}'
      });
      const out = readdirSync(join(root, 'logs')).find((f) =>
        f.endsWith('-suggest-store.json')
      );
      expect(readFileSync(join(root, 'logs', out ?? ''), 'utf8')).toBe(
        '{"ok":true}\n'
      );
    });

    it('does not store without telemetry, and records the tickets all the same', () => {
      suggest(THREE_LINES, { made: THREE, tele: false });
      expect(read('shots')).toBe('');
      expect(read('records')).toContain('suggested COD-3 Third idea');
      expect(read('records')).not.toContain('warn');
      expect(read('notices')).toContain('Agent reel: 3 ideas.');
    });

    it('falls back to the lines anywhere in the result when Linear does not answer, and stores nothing', () => {
      suggest(
        [
          'Today I suggested:',
          'SUGGESTED COD-1 First idea',
          'prose in between',
          '  SUGGESTED COD-2 Second idea',
          '',
          'SUGGESTED COD-1 First idea',
          'SUGGESTED COD-2 Second idea'
        ].join('\n')
      );
      expect(read('shots')).toBe('');
      expect(read('notes')).toContain(
        "warn: suggest: Linear did not list the run's tickets"
      );
      expect(read('records').trim().split('\n')).toEqual([
        'suggested COD-1 First idea · $1.50 in 7 turns',
        'suggested COD-2 Second idea'
      ]);
      expect(read('line')).toBe('2 ideas\n');
    });

    it('falls back when Linear answers without the issues', () => {
      writeFileSync(join(root, 'made.json'), '{"errors":[{}]}');
      suggest('SUGGESTED COD-1 First idea', { made: 'fail' });
      expect(read('shots')).toBe('');
      expect(read('records')).toContain('suggested COD-1 First idea');
    });

    it('builds the Storybook before the session', () => {
      suggest(THREE_LINES, { made: THREE });
      expect(read('pnpm')).toBe('exec nx run storybook:build-storybook\n');
      expect(read('notes')).not.toContain('Storybook');
    });

    it('only notes when the Storybook build fails, and goes on', () => {
      suggest(THREE_LINES, { made: THREE, pnpmRc: 1 });
      expect(read('notes')).toContain(
        'warn: suggest: Storybook did not build, story cards render no before (see '
      );
      expect(read('records')).not.toContain('warn');
      expect(read('records')).toContain('suggested COD-1 First idea');
      expect(storedTickets()).toEqual(['COD-1', 'COD-2', 'COD-3']);
    });

    it('says idea in the singular', () => {
      suggest('x', { made: [['COD-1', 'Only idea']] });
      expect(read('notices')).toContain('Agent reel: 1 idea. Accept');
      expect(read('line')).toBe('1 idea\n');
    });

    it('keeps the tickets and warns when the shots fail', () => {
      suggest(THREE_LINES, { made: THREE, shotsRc: 1 });
      expect(read('notes')).toContain('warn: suggest: shots failed (see ');
      expect(read('records')).toContain('warn  suggest: shots failed, see ');
      expect(read('notices')).toContain('Agent reel: 3 ideas.');
    });

    it('warns when the shots fail with a store answer that has no card count', () => {
      suggest(THREE_LINES, {
        made: THREE,
        shotsRc: 1,
        storeOut: '{"ok":false,"error":"boom"}'
      });
      expect(read('records')).toContain('warn  suggest: shots failed, see ');
    });

    it('takes a partly stored reel for no failure', () => {
      suggest(THREE_LINES, {
        made: THREE,
        shotsRc: 1,
        storeOut: '{"ok":false,"result":{"cards":3}}'
      });
      expect(read('notes')).toContain(
        'suggest: reel stored, some images missing (see '
      );
      expect(read('notes')).not.toContain('warn: suggest: shots failed');
      expect(read('records')).not.toContain('warn');
      expect(read('notices')).toContain('Agent reel: 3 ideas.');
    });

    it('warns without a reel.json and stores nothing', () => {
      suggest(THREE_LINES, { made: THREE, reel: false });
      expect(read('shots')).toBe('');
      expect(read('records')).toContain('warn  suggest: no reel.json, see ');
      expect(read('line')).toBe('3 ideas\n');
    });

    it('records nothing today without a reel', () => {
      suggest('nothing today', { made: [] });
      expect(read('shots')).toBe('');
      expect(read('records')).toBe(
        'nothing  suggest: nothing today · $1.50 in 7 turns\n'
      );
      expect(read('line')).toBe('nothing today\n');
    });

    it('finds nothing today on its own line anywhere in the result', () => {
      suggest('I looked around.\n  nothing today  \nThat is all.', {
        made: []
      });
      expect(read('line')).toBe('nothing today\n');
      expect(read('records')).toContain('nothing  suggest: nothing today');
    });

    it('reports a result without a verdict', () => {
      suggest('thinking out loud', { made: [] });
      expect(read('line')).toBe('no verdict\n');
    });

    it('records what a failed run made, then says it failed, with the cost on the failed row only', () => {
      suggest(THREE_LINES, { made: THREE, rc: 1 });
      const rows = read('records').trim().split('\n');
      expect(rows).toContain('suggested COD-1 First idea');
      expect(rows).toContain('suggested COD-2 Second idea');
      expect(rows.filter((r) => r.includes('$1.50'))).toHaveLength(1);
      expect(rows.find((r) => r.includes('$1.50'))).toMatch(
        /^failed .*claude exited 1/
      );
      expect(read('line')).toBe('3 ideas, then claude failed\n');
    });

    it('records and stores what a capped run made, then says it stopped', () => {
      suggest('SUGGESTED COD-1 First idea\nSUGGESTED COD-2 Second idea', {
        made: THREE.slice(0, 2),
        rc: 1,
        subtype: 'error_max_budget_usd'
      });
      expect(read('records')).toContain('suggested COD-1 First idea');
      expect(read('records')).toContain('suggested COD-2 Second idea');
      expect(read('shots')).toMatch(/^agent shots --reel /);
      expect(read('line')).toBe('2 ideas, then stopped at the budget\n');
    });

    it('says only that a capped run with no ideas stopped', () => {
      suggest('thinking out loud', {
        made: [],
        rc: 1,
        subtype: 'error_max_budget_usd'
      });
      expect(read('line')).toBe('stopped at the budget\n');
    });

    it('ignores the skill template title', () => {
      suggest('x', { made: [['COD-1234', '<the ticket title>']] });
      expect(read('records')).not.toContain('suggested');
      expect(read('line')).toBe('no verdict\n');
    });

    it('ignores an id that is not a ticket', () => {
      suggest('x', {
        made: [
          ['COD-x', 'Bad'],
          ['COD-7', 'Good']
        ]
      });
      expect(read('records').trim()).toBe(
        'suggested COD-7 Good · $1.50 in 7 turns'
      );
      expect(storedTickets()).toEqual(['COD-7']);
    });

    const reels = () =>
      readdirSync(join(root, 'logs')).filter((f) => /-reel\.\w{6}$/.test(f));

    it('removes an empty reel directory after nothing today', () => {
      suggest('nothing today', { made: [], reel: false });
      expect(reels()).toEqual([]);
    });

    it('keeps a reel directory that holds files', () => {
      suggest(THREE_LINES, { made: THREE });
      expect(reels()).toHaveLength(1);
    });

    it('names the reel directory after the log stamp', () => {
      suggest(THREE_LINES, { made: THREE });
      const log =
        readdirSync(join(root, 'logs')).find((f) =>
          f.endsWith('-suggest.log')
        ) ?? '';
      expect(log).not.toBe('');
      expect(reels()).toHaveLength(1);
      expect(reels()[0]).toMatch(
        new RegExp(`^${log.replace('-suggest.log', '-reel')}\\.\\w{6}$`)
      );
    });

    it('makes the reel in the queue home reels dir in the container, writable by the group', () => {
      mkdirSync(join(root, 'reels'));
      suggest(THREE_LINES, { made: THREE, host: 'container' });
      const stamps = readdirSync(join(root, 'reels'));
      expect(stamps).toHaveLength(1);
      expect(stamps[0]).toMatch(/^\d{4}-\d{2}-\d{2}_\d{4}\.\w{6}$/);
      expect(statSync(join(root, 'reels', stamps[0] ?? '')).mode & 0o7777).toBe(
        0o2770
      );
      expect(reels()).toEqual([]);
      expect(read('shots')).toContain(`--reel ${join(root, 'reels')}/`);
    });
  });
});

// A limit never ran the session, so the claude runs give their stamps back and the idle tick waits
describe('run.sh session limit', () => {
  const fn = (name: string) =>
    `${DAILY}\n${SCRIPT}`.match(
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
    expect(at).toBeGreaterThan(SCRIPT.lastIndexOf('would plan $plan_ticket'));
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

describe('run.sh unexported_env', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh');
  let root: string;

  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'platform-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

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
    // Whole values only: CI's own variables carry the branch name, which may
    // hold a word such as from-env
    expect(read('sibling.env')).not.toMatch(
      /DESK_|=(from-file|from-env|file-secret)$/m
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
    expect(SOURCES).not.toMatch(/export [^\n]*(FLY_API_TOKEN|PLATFORM_)/);
    expect(SCRIPT).toContain('typeset -g +x "$v"');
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
    expect(SOURCES).not.toMatch(/export [^\n]*PLATFORM_BACKUP/);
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
      `HOME_DIR="${root}"; REPO="${root}"; LOGS="${root}"; SCRATCH="${root}"; check=false`,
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
    expect(SOURCES).not.toMatch(/export [^\n]*PLATFORM_GITHUB_TOKEN/);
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

describe('run.sh prune step', () => {
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  const today = () => new Date().toLocaleDateString('sv');
  const RESULT = '{"removed":["COD-1"],"kept":[],"failed":[]}';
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
      `#!/bin/sh\necho "$@" >> "${root}/node.calls"\n${body}\n`
    );
    chmodSync(join(bin, 'node'), 0o755);
  };

  // One tick's record_prune, run with the given environment; the detached part is waited for
  const tick = async (
    env: Record<string, string>,
    near = false,
    held = false
  ) => {
    const script = [
      `exec 2>>"${root}/err"`,
      'set -euo pipefail',
      `HOME_DIR="${root}"; REPO="${root}"; check=false`,
      `note() { print -r -- "$*" >> "${root}/notes"; }`,
      `record() { print -r -- "$*" >> "${root}/records"; }`,
      `notice() { print -r -- "$*" >> "${root}/notices"; }`,
      near
        ? 'implement_near() { return 0; }'
        : 'implement_near() { return 1; }',
      fn('prune_warn'),
      fn('record_prune'),
      'record_prune'
    ].join('\n');
    const res = spawnSync('zsh', ['-c', script], {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env['PATH']}`,
        AGENT_QUEUE_HOST: 'container',
        ...env
      },
      stdio: 'ignore'
    });
    expect(res.status).toBe(0);
    for (
      let i = 0;
      i < 100 && !held && existsSync(join(root, 'prune.lock'));
      i++
    )
      await sleep(50);
    expect(read('err')).toBe('');
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'prune-'));
    bin = join(root, 'bin');
    mkdirSync(bin);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('runs every tick, right after the sweep step', () => {
    const at = SCRIPT.indexOf('\nrecord_prune\n');
    expect(at).toBeGreaterThan(SCRIPT.indexOf('\nrecord_sweep\n'));
    expect(at).toBeLessThan(SCRIPT.indexOf('\nCHECKIN_ID=""\n'));
  });

  it('runs once a day, from 04:00, and writes prune.json', async () => {
    stubNode(`echo '${RESULT}'`);
    await tick({ AGENT_QUEUE_PRUNE_HOUR: '03' });
    expect(calls()).toBe(0);
    expect(read('prune-ran-on')).toBe('');
    // a leading zero is not octal
    await tick({ AGENT_QUEUE_PRUNE_HOUR: '08' });
    expect(read('node.calls')).toBe(
      'tools/cdwr/bin/cdwr.mjs agent worktree prune --yes --json\n'
    );
    expect(read('prune-ran-on')).toBe(`${today()}\n`);
    expect(read('notes')).toContain('prune: started');
    const out = JSON.parse(read('prune.json'));
    expect(out.ok).toBe(true);
    expect(out.result).toEqual(JSON.parse(RESULT));
    expect(typeof out.at).toBe('string');
    expect(existsSync(join(root, 'prune.out'))).toBe(false);
    await tick({ AGENT_QUEUE_PRUNE_HOUR: '09' });
    expect(calls()).toBe(1);
    // another day
    writeFileSync(join(root, 'prune-ran-on'), '2000-01-01\n');
    await tick({ AGENT_QUEUE_PRUNE_HOUR: '23' });
    expect(calls()).toBe(2);
  });

  it('does nothing outside the container', async () => {
    stubNode('exit 0');
    await tick({ AGENT_QUEUE_PRUNE_HOUR: '05', AGENT_QUEUE_HOST: '' });
    await sleep(200);
    expect(calls()).toBe(0);
    expect(read('notes')).toBe('');
    expect(read('prune-ran-on')).toBe('');
  });

  it('waits while an implement run is near, and does not stamp the day', async () => {
    stubNode('exit 0');
    await tick({ AGENT_QUEUE_PRUNE_HOUR: '05' }, true);
    await sleep(200);
    expect(calls()).toBe(0);
    expect(read('prune-ran-on')).toBe('');
    await tick({ AGENT_QUEUE_PRUNE_HOUR: '05' });
    expect(calls()).toBe(1);
  });

  it('waits while a session file reads working', async () => {
    stubNode('exit 0');
    mkdirSync(join(root, 'sessions'));
    writeFileSync(join(root, 'sessions', 'a.json'), '{"state":"idle"}');
    writeFileSync(join(root, 'sessions', 'b.json'), '{"state":"working"}');
    await tick({ AGENT_QUEUE_PRUNE_HOUR: '05' });
    await sleep(200);
    expect(calls()).toBe(0);
    expect(read('prune-ran-on')).toBe('');
    writeFileSync(join(root, 'sessions', 'b.json'), '{"state":"ended"}');
    await tick({ AGENT_QUEUE_PRUNE_HOUR: '05' });
    expect(calls()).toBe(1);
  });

  it('keeps a second run out while the lock is held, and takes over an old one', async () => {
    stubNode('exit 0');
    mkdirSync(join(root, 'prune.lock'));
    await tick({ AGENT_QUEUE_PRUNE_HOUR: '05' }, false, true);
    await sleep(200);
    expect(calls()).toBe(0);
    expect(read('prune-ran-on')).toBe('');
    const old = new Date(Date.now() - 61 * 60 * 1000);
    utimesSync(join(root, 'prune.lock'), old, old);
    await tick({ AGENT_QUEUE_PRUNE_HOUR: '05' });
    expect(calls()).toBe(1);
    expect(read('notes')).toContain('warn: cleared prune.lock');
  });

  it('never takes over an old lock whose owner still runs', async () => {
    stubNode('exit 0');
    mkdirSync(join(root, 'prune.lock'));
    writeFileSync(join(root, 'prune.lock', 'pid'), String(process.pid));
    const old = new Date(Date.now() - 61 * 60 * 1000);
    utimesSync(join(root, 'prune.lock'), old, old);
    await tick({ AGENT_QUEUE_PRUNE_HOUR: '05' }, false, true);
    await sleep(200);
    expect(calls()).toBe(0);
    expect(existsSync(join(root, 'prune.lock', 'pid'))).toBe(true);
    expect(read('notes')).not.toContain('warn: cleared prune.lock');
  });

  it('kills a run past its deadline and records the failure', async () => {
    stubNode('exec sleep 30');
    await tick({
      AGENT_QUEUE_PRUNE_HOUR: '05',
      AGENT_QUEUE_PRUNE_DEADLINE: '1'
    });
    expect(read('prune-failed')).toBe(
      'cdwr agent worktree prune timed out after 1s\n'
    );
    expect(JSON.parse(read('prune.json'))).toMatchObject({
      ok: false,
      result: null
    });
  });

  it('puts the detached run pid in the lock while it runs, and removes the lock after', async () => {
    stubNode(
      `sleep 1; cp "${root}/prune.lock/pid" "${root}/seen.pid"; echo '${RESULT}'`
    );
    await tick({ AGENT_QUEUE_PRUNE_HOUR: '05' });
    expect(read('seen.pid')).toMatch(/^\d+\n$/);
    expect(existsSync(join(root, 'prune.lock'))).toBe(false);
    expect(existsSync(join(root, 'prune.err'))).toBe(false);
  });

  it('warns about a failed run once, and clears it', async () => {
    stubNode(
      `echo '${RESULT}'; echo 'first' >&2; echo 'could not remove it' >&2; exit 3`
    );
    const env = { AGENT_QUEUE_PRUNE_HOUR: '05' };
    await tick(env);
    const msg = 'cdwr agent worktree prune failed (3): could not remove it';
    expect(read('prune-failed')).toBe(`${msg}\n`);
    expect(JSON.parse(read('prune.json'))).toMatchObject({
      ok: false,
      error: msg,
      result: JSON.parse(RESULT)
    });
    expect(read('records')).toBe('');
    // the same day: no new run, the failure is warned and removed
    await tick(env);
    expect(read('records')).toBe(`warn  prune: ${msg}\n`);
    expect(read('notes')).toContain(`warn: prune: ${msg}`);
    expect(read('notices')).toBe(`action prune Prune: ${msg}\n`);
    expect(existsSync(join(root, 'prune-failed'))).toBe(false);
    expect(calls()).toBe(1);
  });

  it('sends at most one notice an hour', async () => {
    stubNode('exit 3');
    const env = { AGENT_QUEUE_PRUNE_HOUR: '05' };
    await tick(env);
    await tick(env);
    writeFileSync(
      join(root, 'prune-failed'),
      'cdwr agent worktree prune failed (4)\n'
    );
    await tick(env);
    expect(read('notices')).toBe(
      'action prune Prune: cdwr agent worktree prune failed (3)\n'
    );
    expect(read('notes')).toContain(
      'warn: prune: cdwr agent worktree prune failed (4)'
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
    expect(SOURCES).not.toMatch(/^notify\(\) \{/m);
    expect(SOURCES).not.toContain('notify-slack.sh');
    // The dial is only ever written; every mention is a tmp write, its mv or an rm
    const WRITES = [
      /> "\$HOME_DIR\/notify-(?:level|mute-until)\.tmp"/g,
      /mv "\$HOME_DIR\/notify-(?:level|mute-until)\.tmp" "\$HOME_DIR\/notify-(?:level|mute-until)"/g,
      /rm -f "\$HOME_DIR\/notify-mute-until"/g
    ];
    const mentions = SOURCES.split('\n').filter((l) =>
      /notify-(level|mute-until)/.test(l)
    );
    expect(mentions.length).toBeGreaterThan(0);
    for (const line of mentions) {
      const rest = WRITES.reduce((l, w) => l.replace(w, ''), line);
      expect(rest).not.toMatch(/notify-(level|mute-until)/);
    }
    expect(SOURCES).not.toMatch(/\bnotify "/);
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

  it('backs the relay up off the container, never on --check', () => {
    expect(SCRIPT).toContain(
      'if ! $check && [[ "${AGENT_QUEUE_HOST:-}" != container ]]; then notices_fallback "$HOME_DIR" || true; fi'
    );
    expect(SCRIPT.indexOf('notices_fallback "$HOME_DIR"')).toBeGreaterThan(
      SCRIPT.indexOf('notices_drain "$HOME_DIR"')
    );
    expect(SCRIPT.match(/notices_fallback "\$HOME_DIR"/g)).toHaveLength(1);
  });
});

// --check may run as a user who can read the queue home but not write it. Root writes through
// chmod, so a read-only log can't be made there.
describe.skipIf(process.getuid?.() === 0)(
  'run.sh with a scheduler.log it cannot write',
  () => {
    requireTools('zsh', 'jq', 'git');
    let root: string;
    let home: string;
    let log: string;
    const before = 'earlier line\n';
    const SCRIPT_PATH = fileURLToPath(
      new URL('../../../agent-queue/run.sh', import.meta.url)
    );

    // No Linear credentials, so both a --check and a normal run end at the skip, before any network
    const run = (...args: string[]) =>
      spawnSync('zsh', [SCRIPT_PATH, ...args], {
        encoding: 'utf8',
        env: {
          PATH: process.env['PATH'],
          HOME: root,
          TMPDIR: root,
          AGENT_QUEUE_HOME: home,
          AGENT_QUEUE_REPO: join(root, 'repo'),
          AGENT_QUEUE_LINEAR_CLIENT_ID: '',
          AGENT_QUEUE_LINEAR_CLIENT_SECRET: '',
          AGENT_QUEUE_LINEAR_KEY: ''
        }
      });
    const lastLine = (out: string) => out.trim().split('\n').pop();
    const lockDirs = () =>
      readdirSync(home).filter((name) => name.includes('lock'));

    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), 'run-log-'));
      home = join(root, 'home');
      mkdirSync(join(root, 'repo'));
      execFileSync('git', ['init', '-q', join(root, 'repo')]);
      mkdirSync(join(home, 'logs'), { recursive: true });
      log = join(home, 'logs', 'scheduler.log');
      writeFileSync(log, before);
    });
    afterEach(() => {
      if (existsSync(join(home, 'logs'))) chmodSync(join(home, 'logs'), 0o755);
      rmSync(root, { recursive: true, force: true });
    });

    it('reads a read-only log and writes nothing on --check', () => {
      chmodSync(log, 0o444);
      chmodSync(join(home, 'logs'), 0o555);
      const lockedBefore = lockDirs();
      const r = run('--check');
      expect(r.status).toBe(0);
      const lines = r.stdout.trim().split('\n');
      expect(
        lines.some((l) => l.startsWith('log: scheduler.log not writable by '))
      ).toBe(true);
      expect(lastLine(r.stdout)).toMatch(/^skip: no Linear credentials/);
      expect(readFileSync(log, 'utf8')).toBe(before);
      expect(lockDirs()).toEqual(lockedBefore);
      expect(existsSync(join(home, 'lock'))).toBe(false);
      // The scratch dir is gone too, on an exit before on_exit's trap
      expect(readdirSync(root).sort()).toEqual(['home', 'repo']);
    });

    it('creates no logs dir on --check', () => {
      rmSync(join(home, 'logs'), { recursive: true });
      const r = run('--check');
      expect(r.status).toBe(0);
      expect(lastLine(r.stdout)).toMatch(/^skip: no Linear credentials/);
      expect(readdirSync(home)).toEqual([]);
    });

    it('does not append to a writable log on --check', () => {
      const r = run('--check');
      expect(r.status).toBe(0);
      expect(r.stdout).not.toContain('scheduler.log not writable');
      expect(lastLine(r.stdout)).toMatch(/^skip: no Linear credentials/);
      expect(readFileSync(log, 'utf8')).toBe(before);
      expect(existsSync(join(home, 'lock'))).toBe(false);
    });

    it('goes on after a failed append, naming the log once on stderr', () => {
      chmodSync(log, 0o444);
      const r = run();
      expect(r.status).toBe(0);
      expect(r.stderr).toContain('scheduler.log not writable');
      expect(r.stderr.match(/scheduler\.log not writable/g)).toHaveLength(1);
      expect(readFileSync(log, 'utf8')).toBe(before);
    });
  }
);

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

// The plan's windows each tick: the container's probe and plan-windows.json
describe('run.sh plan windows', () => {
  requireTools('zsh', 'jq');
  const fn = (name: string) =>
    SCRIPT.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  const QUEUE = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  const PROBE_LINE = JSON.stringify({
    type: 'rate_limit_event',
    rate_limit_info: {
      status: 'allowed',
      unifiedWindows: { seven_day: { utilization: 0.22, resetsAt: 1798902000 } }
    }
  });
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'run-sh-plan-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const run = (body: string, env: Record<string, string> = {}) =>
    spawnSync(
      'zsh',
      [
        '-c',
        [
          // run.sh's own options: a failure the functions don't guard ends the tick
          'set -euo pipefail',
          `HOME_DIR="${dir}" SCRATCH="${dir}" WATCH_DIR="${QUEUE}" PLAN_PROBE_BUDGET_USD=0.05`,
          `note() { print -r -- "$*" >> "${dir}/notes"; }`,
          'supabase_select_checked() { return 1; }',
          `plan_usage_record() { print -r -- "$*" >> "${dir}/recorded"; }`,
          `limit_held() { [[ -e "${dir}/held" ]]; }`,
          'claude_env=(env)',
          `claude_launch=("${dir}/claude")`,
          fn('watch'),
          fn('watch_err'),
          fn('plan_probe'),
          fn('plan_probe_left_out'),
          fn('plan_windows_write'),
          body
        ].join('\n')
      ],
      { encoding: 'utf8', env: { ...process.env, ...env } }
    );
  const read = (name: string) =>
    existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '';
  const stubClaude = (lines: string[]) => {
    writeFileSync(
      join(dir, 'claude'),
      `#!/bin/zsh\nprint -r -- "$*" > "${dir}/claude-args"\n${lines.map((l) => `print -r -- '${l}'`).join('\n')}\n`
    );
    chmodSync(join(dir, 'claude'), 0o755);
  };

  describe('plan_probe', () => {
    it('records the windows of the stream with the throttle skipped, in the container', () => {
      stubClaude(['{"type":"system"}', PROBE_LINE, '{"type":"result"}']);
      const r = run('plan_probe', { AGENT_QUEUE_HOST: 'container' });
      expect(r.status).toBe(0);
      expect(read('recorded').trim()).toBe(
        '{"seven_day":{"resets_at":1798902000,"used_percentage":22}} force'
      );
      // No tools, hooks or settings, and the cheap model
      expect(read('claude-args')).toContain('--model haiku');
      expect(read('claude-args')).toContain(
        '--setting-sources  --system-prompt'
      );
      expect(read('claude-args')).toContain('--tools  --strict-mcp-config');
      expect(read('claude-args')).toContain(
        '--output-format stream-json --verbose'
      );
    });

    it('runs nowhere but the container', () => {
      stubClaude([PROBE_LINE]);
      run('plan_probe', { AGENT_QUEUE_HOST: 'launchd' });
      expect(read('claude-args')).toBe('');
      expect(read('recorded')).toBe('');
    });

    it('skips a sample under 5 minutes old, and runs once it is older', () => {
      stubClaude([PROBE_LINE]);
      const at = (s: number) =>
        writeFileSync(
          join(dir, 'rate-limits.json'),
          JSON.stringify({
            at: new Date(Date.now() - s * 1000)
              .toISOString()
              .replace(/\.\d+Z$/, 'Z'),
            rate_limits: {}
          })
        );
      at(120);
      run('plan_probe', { AGENT_QUEUE_HOST: 'container' });
      expect(read('claude-args')).toBe('');
      at(400);
      run('plan_probe', { AGENT_QUEUE_HOST: 'container' });
      expect(read('recorded')).toContain('force');
    });

    it('runs no probe while a session-limit hold is in force', () => {
      stubClaude([PROBE_LINE]);
      writeFileSync(join(dir, 'held'), '');
      run('plan_probe', { AGENT_QUEUE_HOST: 'container' });
      expect(read('claude-args')).toBe('');
    });

    it('notes a window the plan left out once per change, with its raw entry', () => {
      stubClaude([PROBE_LINE]);
      run('plan_probe', { AGENT_QUEUE_HOST: 'container' });
      expect(read('notes').trim()).toBe(
        'warn: plan probe: windows left out: {"five_hour":"absent"}'
      );
      rmSync(join(dir, 'recorded'));
      run('plan_probe', { AGENT_QUEUE_HOST: 'container' });
      expect(read('notes').trim().split('\n')).toHaveLength(1);
      expect(read('recorded')).toContain('force');
    });

    it('notes a window the filter dropped, and forgets once both come back', () => {
      const dropped = JSON.stringify({
        type: 'rate_limit_event',
        rate_limit_info: {
          unifiedWindows: {
            five_hour: { utilization: 0, resetsAt: null },
            seven_day: { utilization: 0.22, resetsAt: 1798902000 }
          }
        }
      });
      stubClaude([dropped]);
      run('plan_probe', { AGENT_QUEUE_HOST: 'container' });
      expect(read('notes').trim()).toBe(
        'warn: plan probe: windows left out: {"five_hour":{"resetsAt":null,"utilization":0}}'
      );
      const both = JSON.stringify({
        type: 'rate_limit_event',
        rate_limit_info: {
          unifiedWindows: {
            five_hour: { utilization: 0.1, resetsAt: 1798902000 },
            seven_day: { utilization: 0.22, resetsAt: 1798902000 }
          }
        }
      });
      stubClaude([both]);
      run('plan_probe', { AGENT_QUEUE_HOST: 'container' });
      expect(existsSync(join(dir, 'plan-probe-left-out'))).toBe(false);
      expect(read('notes').trim().split('\n')).toHaveLength(1);
    });

    it('notes a dropped window again only when more than its figures change', () => {
      const event = (u: number) =>
        JSON.stringify({
          type: 'rate_limit_event',
          rate_limit_info: {
            unifiedWindows: {
              five_hour: { utilization: u, resetsAt: null },
              seven_day: { utilization: 0.22, resetsAt: 1798902000 }
            }
          }
        });
      stubClaude([event(0.01)]);
      run('plan_probe', { AGENT_QUEUE_HOST: 'container' });
      stubClaude([event(0.02)]);
      run('plan_probe', { AGENT_QUEUE_HOST: 'container' });
      expect(read('notes').trim().split('\n')).toHaveLength(1);
    });

    it('reads the raw windows from the event the windows came from', () => {
      const empty = JSON.stringify({
        type: 'rate_limit_event',
        rate_limit_info: { unifiedWindows: {} }
      });
      stubClaude([PROBE_LINE, empty]);
      run('plan_probe', { AGENT_QUEUE_HOST: 'container' });
      expect(read('notes').trim()).toBe(
        'warn: plan probe: windows left out: {"five_hour":"absent"}'
      );
    });

    it('notes a stream without windows and records nothing', () => {
      stubClaude(['{"type":"result"}']);
      const r = run('plan_probe', { AGENT_QUEUE_HOST: 'container' });
      expect(r.status).toBe(0);
      expect(read('recorded')).toBe('');
      expect(read('notes')).toContain('plan probe: no plan windows');
    });

    it('survives a claude that fails without output, as the tick must', () => {
      writeFileSync(join(dir, 'claude'), '#!/bin/zsh\nexit 3\n');
      chmodSync(join(dir, 'claude'), 0o755);
      const r = run('plan_probe; print -r -- after', {
        AGENT_QUEUE_HOST: 'container'
      });
      expect(r.status).toBe(0);
      expect(r.stdout.trim()).toBe('after');
      expect(read('notes')).toContain('plan probe: no plan windows');
    });

    it("skips while another host's sample is under 5 minutes old", () => {
      stubClaude([PROBE_LINE]);
      const fresh = new Date(Date.now() - 60_000)
        .toISOString()
        .replace('Z', '+00:00');
      const r = run(
        `supabase_select_checked() { print -r -- '[{"sampled_at":"${fresh}"}]'; }\nplan_probe`,
        { AGENT_QUEUE_HOST: 'container' }
      );
      expect(r.status).toBe(0);
      expect(read('claude-args')).toBe('');
    });
  });

  describe('plan_windows_write', () => {
    const now = Math.floor(Date.now() / 1000);
    const iso = (s: number) => new Date(s * 1000).toISOString();
    const rowsFn = (rows: unknown[] | null) =>
      rows === null
        ? 'supabase_select_checked() { return 1; }'
        : `supabase_select_checked() { print -r -- '${JSON.stringify(rows)}'; }`;

    it("takes this host's newest sample over the older plan_usage rows", () => {
      writeFileSync(
        join(dir, 'rate-limits.json'),
        JSON.stringify({
          at: iso(now - 60).replace(/\.\d+Z$/, 'Z'),
          rate_limits: {
            seven_day: { used_percentage: 30, resets_at: now + 86400 }
          }
        })
      );
      const old = {
        kind: 'seven_day',
        resets_at: iso(now + 86400).replace('Z', '+00:00'),
        used_percentage: 20,
        sampled_at: iso(now - 3600).replace('Z', '+00:00')
      };
      const r = run(`${rowsFn([old])}\nplan_windows_write`);
      expect(r.status).toBe(0);
      const out = JSON.parse(read('plan-windows.json'));
      expect(out.five_hour).toBeNull();
      expect(out.seven_day).toMatchObject({
        reset: false,
        used: 30,
        stale: false
      });
      expect(out.error).toBeUndefined();
    });

    it('writes the file with the reason when plan_usage is unreadable', () => {
      const r = run(`${rowsFn(null)}\nplan_windows_write`);
      expect(r.status).toBe(0);
      expect(JSON.parse(read('plan-windows.json'))).toEqual({
        five_hour: null,
        seven_day: null,
        error: 'plan_usage unreadable'
      });
    });
  });
});

// plan-usage.sh as the run scripts source it: under err_exit, on a host with no state yet
describe('plan-usage.sh in the run scripts', () => {
  requireTools('zsh', 'jq');
  const LIB = fileURLToPath(
    new URL('../../../agent-queue/plan-usage.sh', import.meta.url)
  );
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'plan-usage-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const run = (body: string) =>
    spawnSync(
      'zsh',
      [
        '-c',
        [
          'set -euo pipefail',
          `source "${LIB}"`,
          `plan_usage_send() { print -r -- "$1" >> "${dir}/sent"; }`,
          body
        ].join('\n')
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, AGENT_QUEUE_HOME: join(dir, 'home') }
      }
    );

  it('records on a fresh host without failing the caller', () => {
    const r = run(
      `plan_usage_record '{"seven_day":{"resets_at":1798902000,"used_percentage":22}}'; sleep 0.2; print -r -- after`
    );
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe('after');
    expect(
      JSON.parse(readFileSync(join(dir, 'home', 'rate-limits.json'), 'utf8'))
        .rate_limits
    ).toEqual({ seven_day: { resets_at: 1798902000, used_percentage: 22 } });
  });

  it('records again at once with force, inside the throttle', () => {
    const limits = `'{"seven_day":{"resets_at":1798902000,"used_percentage":22}}'`;
    const r = run(
      `plan_usage_record ${limits}; plan_usage_record ${limits}; plan_usage_record ${limits} force; sleep 0.2`
    );
    expect(r.status).toBe(0);
    expect(
      readFileSync(join(dir, 'sent'), 'utf8').trim().split('\n')
    ).toHaveLength(2);
  });

  it("leaves the external stat alone, which github-app.sh's mode check runs", () => {
    const r = run('whence -w stat');
    expect(r.stdout.trim()).toBe('stat: command');
  });
});
