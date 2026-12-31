import { execFileSync, spawnSync } from 'node:child_process';
import {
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

import { requireTools } from '../../testing/require-tools';

// The deploy watch lives in deploy-watch.sh, which run.sh sources; its functions are cut out of it
const SCRIPT = readFileSync(
  fileURLToPath(
    new URL('../../../agent-queue/deploy-watch.sh', import.meta.url)
  ),
  'utf8'
);

// A function of the script, from its header to its closing brace; throws when there is none
const cutFn = (name: string) => {
  const start = SCRIPT.indexOf(`\n${name}() {`) + 1;
  if (start === 0) throw new Error(`${name}() is not in deploy-watch.sh`);
  const end = SCRIPT.indexOf('\n}\n', start);
  if (end === -1) throw new Error(`${name}() has no closing brace`);
  return SCRIPT.slice(start, end + 3);
};

describe('deploy-watch.sh read_deploy', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  const source = [
    cutFn('deploy_warn'),
    cutFn('deploy_of'),
    cutFn('later_builds'),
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
      // A later image build list answers from builds-<workflow file>.json, else an empty list
      '*-image.yml/runs*) [[ -f "$ROOT/builds-fail" ]] && return 1; k=${${3##*workflows/}%%/*}; f="$ROOT/builds-$k.json"; [[ -f "$f" ]] && cat "$f" || print -r -- \'{"workflow_runs":[]}\' ;;',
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

  describe('a failed image build superseded on main', () => {
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
    const recheck = (over: Record<string, unknown> = {}) => ({
      ...merged,
      deploy: {
        state: 'failure',
        run: ref('Desk image').url,
        at: ago(3_600_000)
      },
      ...over
    });
    const laterUrl = 'https://github.com/codeware-sthlm/cdwr/actions/runs/401';
    const laterRun = (head: string, over: Record<string, unknown> = {}) => ({
      head_sha: head,
      status: 'completed',
      conclusion: 'success',
      created_at: '2026-01-04T00:00:00Z',
      html_url: laterUrl,
      ...over
    });
    const desk = (runs: unknown[], total_count?: number) => ({
      'builds-desk-image.yml.json': { total_count, workflow_runs: runs }
    });
    const failedDesk = [build('Desk image', 'failure')];

    it('lists the later runs of the failed workflow on main since the merge', () => {
      expect(cutFn('later_builds')).toContain(
        'actions/workflows/$file/runs?branch=main&event=push&created=%3E%3D$merged&per_page=100'
      );
      run(merged, [newest], [], failedDesk);
      expect(read('calls')).toContain(
        `actions/workflows/desk-image.yml/runs?branch=main&event=push&created=%3E%3D${merged.mergedAt}&per_page=100`
      );
    });

    it('recovers on a recheck once a later run on a descendant is green', () => {
      const r = run(recheck(), [newest], [], failedDesk, {
        contains: ['beef4561'],
        files: desk([laterRun('beef4561')])
      });
      const deploy = JSON.parse(r.stdout);
      expect(deploy).toMatchObject({
        state: 'success',
        run: newest.html_url,
        failed: [],
        pending: [],
        recovered: 'failure',
        superseded: [{ ...ref('Desk image'), by: 'beef456' }]
      });
      expect(deploy).not.toHaveProperty('via');
    });

    it('reads success on a first read too', () => {
      const r = run(merged, [newest], [], failedDesk, {
        contains: ['beef4561'],
        files: desk([laterRun('beef4561')])
      });
      expect(JSON.parse(r.stdout)).toMatchObject({
        state: 'success',
        superseded: [{ ...ref('Desk image'), by: 'beef456' }]
      });
    });

    it('keeps the failure for a green run on a commit that does not contain it', () => {
      const r = run(recheck(), [newest], [], failedDesk, {
        files: desk([laterRun('aaa1111')])
      });
      const deploy = JSON.parse(r.stdout);
      expect(deploy).toMatchObject({
        state: 'failure',
        failed: [ref('Desk image')]
      });
      expect(deploy).not.toHaveProperty('superseded');
      expect(read('git-calls')).toContain('aaa1111');
    });

    it('reads unknown with by while the later run still goes past 3 hours', () => {
      const r = run(
        recheck({ mergedAt: ago(4 * 3_600_000) }),
        [newest],
        [],
        failedDesk,
        {
          contains: ['beef4561'],
          files: desk([
            laterRun('beef4561', { status: 'in_progress', conclusion: null })
          ])
        }
      );
      expect(JSON.parse(r.stdout)).toMatchObject({
        state: 'unknown',
        failed: [],
        pending: [{ name: 'Desk image', url: laterUrl, by: 'beef456' }]
      });
    });

    it('prefers an older green run over a newer one still going', () => {
      const r = run(recheck(), [newest], [], failedDesk, {
        contains: ['beef4561', 'f00d7890'],
        files: desk([
          laterRun('beef4561'),
          laterRun('f00d7890', {
            status: 'in_progress',
            conclusion: null,
            created_at: '2026-01-05T00:00:00Z'
          })
        ])
      });
      expect(JSON.parse(r.stdout)).toMatchObject({
        state: 'success',
        superseded: [{ ...ref('Desk image'), by: 'beef456' }]
      });
    });

    it('keeps the failure and notes a warn when the list cannot be read', () => {
      writeFileSync(join(root, 'builds-fail'), '');
      const r = run(recheck(), [newest], [], failedDesk, {
        contains: ['beef4561']
      });
      expect(JSON.parse(r.stdout)).toMatchObject({ state: 'failure' });
      expect(read('notes')).toContain(
        'warn: watch: could not read the later desk-image.yml runs of cafe123 (COD-5)'
      );
    });

    it('keeps the failure past one page of runs', () => {
      const r = run(recheck(), [newest], [], failedDesk, {
        contains: ['beef4561'],
        files: desk([laterRun('beef4561')], 101)
      });
      expect(JSON.parse(r.stdout)).toMatchObject({ state: 'failure' });
      expect(read('notes')).toContain(
        'warn: watch: more than 100 desk-image.yml runs since cafe123 (COD-5), not read'
      );
    });

    it('passes over a run head that is not fetched, with a note', () => {
      const r = run(recheck(), [newest], [], failedDesk, {
        contains: ['beef4561'],
        unknown: ['f00d7890'],
        files: desk([
          laterRun('beef4561'),
          laterRun('f00d7890', { created_at: '2026-01-05T00:00:00Z' })
        ])
      });
      expect(JSON.parse(r.stdout)).toMatchObject({
        state: 'success',
        superseded: [{ ...ref('Desk image'), by: 'beef456' }]
      });
      expect(read('notes')).toContain(
        'warn: watch: could not tell whether f00d7890 contains cafe123 (COD-5)'
      );
    });

    it('keeps the stored failure with the pending list while a later run goes within 3 hours', () => {
      const entry = recheck();
      const r = run(entry, [newest], [], failedDesk, {
        contains: ['beef4561'],
        files: desk([
          laterRun('beef4561', { status: 'in_progress', conclusion: null })
        ])
      });
      const deploy = JSON.parse(r.stdout);
      expect(deploy).toMatchObject({
        state: 'failure',
        at: entry.deploy.at,
        pending: [{ name: 'Desk image', url: laterUrl, by: 'beef456' }]
      });
      expect(deploy.checkedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    });

    it('does not look while the merge commit’s own deploy run still goes', () => {
      run(
        merged,
        [{ ...newest, status: 'in_progress', conclusion: null }],
        [],
        failedDesk
      );
      expect(read('calls')).not.toContain('actions/workflows/');
    });

    it('passes over a run on the merge commit itself', () => {
      const r = run(recheck(), [newest], [], failedDesk, {
        files: desk([laterRun('cafe123')])
      });
      expect(JSON.parse(r.stdout)).toMatchObject({ state: 'failure' });
      expect(read('git-calls')).not.toContain('cafe123 cafe123');
    });

    it('never lists later builds when no image build failed', () => {
      run(merged, [newest], [], [build('Desk image', 'success')]);
      expect(read('calls')).not.toContain('actions/workflows/');
    });

    it('leaves a failed Fly Deployment failed', () => {
      const r = run(
        recheck(),
        [{ ...newest, conclusion: 'failure' }],
        [],
        failedDesk,
        { contains: ['beef4561'], files: desk([laterRun('beef4561')]) }
      );
      expect(JSON.parse(r.stdout)).toMatchObject({
        state: 'failure',
        failed: [{ name: 'Fly Deployment', url: newest.html_url }]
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

describe('deploy-watch.sh deploy_health', () => {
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

describe('deploy-watch.sh live_read', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  const source = cutFn('live_read');
  requireTools('zsh', 'jq');
  let root: string;
  const read = (name: string) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  const lines = (name: string) => read(name).split('\n').filter(Boolean);
  const ago = (ms: number) =>
    new Date(Date.now() - ms).toISOString().replace(/\.\d+Z$/, 'Z');

  const merged = (over: Record<string, unknown> = {}) => ({
    pr: 754,
    state: 'merged',
    mergeCommit: 'cafe123',
    mergedAt: ago(3_600_000),
    ...over
  });
  const TARGETS = [
    { target: 'cdwr-cms', kind: 'app', sha: 'cafe123', state: 'live' },
    { target: 'cdwr-web', kind: 'app', sha: 'beef456', state: 'deploying' }
  ];
  const RESULT = {
    ticket: 'COD-5',
    pr: 754,
    sha: 'cafe123',
    mergedAt: '2026-10-01T00:00:00Z',
    at: '2026-10-01T01:00:00Z',
    done: false,
    targets: TARGETS
  };

  // A cdwr.mjs that appends what it got to child.jsonl, then acts as `body` says
  const cdwr = (body: string) => {
    mkdirSync(join(root, 'repo/tools/cdwr/bin'), { recursive: true });
    writeFileSync(
      join(root, 'repo/tools/cdwr/bin/cdwr.mjs'),
      [
        `import { appendFileSync } from 'node:fs';`,
        `const e = process.env;`,
        `const argv = process.argv.slice(2);`,
        `appendFileSync(${JSON.stringify(join(root, 'child.jsonl'))}, JSON.stringify({ argv,`,
        `  env: { url: e.AGENT_SUPABASE_URL ?? null, key: !!e.AGENT_SUPABASE_ANON_KEY, gh: e.GH_TOKEN ?? null } }) + '\\n');`,
        body
      ].join('\n')
    );
  };
  const OK = `console.log(JSON.stringify({ ok: true, result: ${JSON.stringify(RESULT)} }));`;
  const calls = () =>
    lines('child.jsonl').map((l) => JSON.parse(l) as Record<string, any>);

  // Runs live_read on an entry; the Supabase credentials are unexported shell variables
  const run = (entry: unknown, deadline = 3, ghToken = '') => {
    writeFileSync(join(root, 'entry.json'), JSON.stringify(entry));
    const script = [
      `ROOT="${root}"; HOME_DIR="${root}"; REPO="${root}/repo"`,
      `AGENT_QUEUE_LIVE_DEADLINE=${deadline}`,
      'AGENT_SUPABASE_URL=https://db.example; typeset +x AGENT_SUPABASE_URL',
      'AGENT_SUPABASE_ANON_KEY=anon-x; typeset +x AGENT_SUPABASE_ANON_KEY',
      `note() { print -r -- "$*" >> "$ROOT/notes"; }`,
      `deploy_warn() { print -r -- "$1" >> "$ROOT/warns"; }`,
      `watch() { jq -L "${DIR}" "$@"; }`,
      source,
      // The real call form: a command substitution waits for every writer of its pipe
      'out="$(live_read "$(cat "$ROOT/entry.json")" COD-5)"',
      'print -r -- "$out"'
    ].join('\n');
    const env = { ...process.env, GH_TOKEN: ghToken };
    const res = spawnSync('zsh', ['-c', script], { encoding: 'utf8', env });
    return {
      res,
      entry: res.stdout.trim() ? JSON.parse(res.stdout) : null
    };
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'live-read-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('prints nothing and runs nothing when the read is not due', () => {
    cdwr(OK);
    const { res } = run(merged({ live: { at: ago(60_000), done: false } }));
    expect(res.stdout.trim()).toBe('');
    expect(calls()).toEqual([]);
  });

  it('stores what the command read as live, with its time and done', () => {
    cdwr(OK);
    const entry = merged();
    const { entry: out } = run(entry);
    expect(out).toEqual({
      ...entry,
      live: { at: RESULT.at, done: false, targets: TARGETS }
    });
  });

  it('hands the merge commit and its merge time to the command', () => {
    cdwr(OK);
    const entry = merged();
    run(entry);
    expect(calls()[0]?.['argv']).toEqual([
      'agent',
      'deployed',
      '--sha',
      'cafe123',
      '--merged-at',
      entry.mergedAt,
      '--yes',
      '--json'
    ]);
  });

  it('gives the Supabase credentials to the command, from unexported shell variables', () => {
    cdwr(OK);
    run(merged());
    expect(calls()[0]?.['env']).toMatchObject({
      url: 'https://db.example',
      key: true
    });
  });

  it('keeps the last read and notes a warn when the command fails', () => {
    cdwr(`console.log('{"ok":false}'); process.exit(1);`);
    const entry = merged({
      live: { at: ago(700_000), done: false, targets: TARGETS }
    });
    const { entry: out } = run(entry);
    expect(out).toEqual(entry);
    expect(lines('notes')).toEqual([
      'warn: watch: COD-5 where it is live not read: cdwr agent deployed failed (1)'
    ]);
    expect(lines('warns')).toEqual(['COD-5']);
  });

  it('retries once as the signed-in user when an App token is set', () => {
    cdwr(`if (process.env.GH_TOKEN) process.exit(1); ${OK}`);
    const entry = merged();
    const { entry: out } = run(entry, 3, 'app-token');
    expect(out.live.targets).toEqual(TARGETS);
    expect(calls().map((c) => c['env'].gh)).toEqual(['app-token', '']);
  });

  it('stops the command at its deadline and keeps the entry', () => {
    cdwr('setTimeout(() => undefined, 5000);');
    const entry = merged();
    const { entry: out } = run(entry, 1);
    expect(out).toEqual(entry);
    expect(lines('notes')).toEqual([
      'warn: watch: COD-5 where it is live not read: timed out after 1s'
    ]);
  });
});

describe('deploy-watch.sh deploy_followup', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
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

describe('deploy-watch.sh revert_tick', () => {
  const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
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

describe('deploy-watch.sh open_revert', () => {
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
