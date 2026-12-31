import {
  type Candidate,
  changedPaths,
  handoffArgs,
  isBuildOutput,
  isTicket,
  isTicketWorktree,
  orphanDaemons,
  parseDirty,
  parsePrDoneAt,
  parsePrHead,
  parsePrState,
  parseWorktreeList,
  patchExpired,
  patchFile,
  pruneHandoff,
  pruneVerdict,
  worktreePath,
  worktreeRepo
} from './worktree.logic';

describe('isTicket', () => {
  it.each([
    ['COD-529', true],
    ['cod-1', true],
    ['COD-', false],
    ['COD-12a', false],
    ['ABC-12', false],
    ['COD-12 ', false]
  ])('%s -> %s', (value, expected) => {
    expect(isTicket(value)).toBe(expected);
  });
});

describe('worktreeRepo', () => {
  it('is the checkout the command runs from', () => {
    expect(worktreeRepo({}, '/work/codeware-agent')).toBe(
      '/work/codeware-agent'
    );
    expect(worktreeRepo({ AGENT_QUEUE_WORKTREE_REPO: '' }, '/w/a')).toBe(
      '/w/a'
    );
  });

  it('is the clone the environment names, for a session that must not write the checkout', () => {
    expect(
      worktreeRepo(
        { AGENT_QUEUE_WORKTREE_REPO: '/work/codeware-session' },
        '/work/codeware-agent'
      )
    ).toBe('/work/codeware-session');
  });
});

describe('worktreePath', () => {
  it.each([
    ['/w/codeware-queue', 'COD-529', '/w/codeware-cod-529'],
    ['/w/codeware-cod-1', 'cod-2', '/w/codeware-cod-2']
  ])('%s + %s -> %s', (root, ticket, expected) => {
    expect(worktreePath(root, ticket)).toBe(expected);
  });
});

describe('isTicketWorktree', () => {
  it.each([
    ['/w/codeware-cod-529', true],
    ['/w/codeware-agent', false],
    ['/w/codeware-queue', false],
    ['/w/codeware-cod-529-old', false],
    ['/w/codeware', false]
  ])('%s -> %s', (path, expected) => {
    expect(isTicketWorktree(path)).toBe(expected);
  });
});

describe('parseWorktreeList', () => {
  it('reads paths and branches, detached entries have none', () => {
    const text = `worktree /w/codeware
HEAD abc
branch refs/heads/main

worktree /w/codeware-agent
HEAD def
detached

worktree /w/codeware-cod-529
HEAD 123
branch refs/heads/cod-529-keep-going/x
`;
    expect(parseWorktreeList(text)).toEqual([
      { path: '/w/codeware', branch: 'main' },
      { path: '/w/codeware-agent', branch: undefined },
      { path: '/w/codeware-cod-529', branch: 'cod-529-keep-going/x' }
    ]);
  });

  it('is empty for empty output', () => {
    expect(parseWorktreeList('')).toEqual([]);
  });
});

describe('orphanDaemons', () => {
  const nx = (dir: string) =>
    `/usr/bin/node ${dir}/node_modules/.pnpm/nx@22.0.0/node_modules/nx/src/daemon/server/start.js`;
  const existing = ['/w/codeware', '/w/codeware-cod-2'];

  it('finds the daemon of a worktree that is gone, with leading spaces', () => {
    const ps = `  101 ${nx('/w/codeware-cod-1')}\n12345 ${nx('/w/codeware-cod-1')}\n`;
    expect(orphanDaemons(ps, existing, '/w')).toEqual([
      { pid: 101, path: '/w/codeware-cod-1' },
      { pid: 12345, path: '/w/codeware-cod-1' }
    ]);
  });

  it('finds the plugin worker of a gone worktree', () => {
    const ps = ` 7 node /w/codeware-cod-1/node_modules/nx/src/project-graph/plugins/isolation/plugin-worker.js`;
    expect(orphanDaemons(ps, existing, '/w')).toEqual([
      { pid: 7, path: '/w/codeware-cod-1' }
    ]);
  });

  it('ignores the daemon of an existing worktree and of the main checkout', () => {
    const ps = ` 1 ${nx('/w/codeware-cod-2')}\n 2 ${nx('/w/codeware')}\n`;
    expect(orphanDaemons(ps, existing, '/w')).toEqual([]);
  });

  it('ignores a checkout that is not a ticket one or lies elsewhere', () => {
    const ps = ` 1 ${nx('/w/codeware-agent')}\n 2 ${nx('/other/codeware-cod-9')}\n`;
    expect(orphanDaemons(ps, existing, '/w')).toEqual([]);
  });

  it('ignores other node processes', () => {
    const ps = ` 1 node /w/codeware-cod-1/node_modules/.bin/vite\n 2 -zsh\n\n`;
    expect(orphanDaemons(ps, existing, '/w')).toEqual([]);
  });
});

describe('parsePrState', () => {
  it.each([
    ['[{"number":1,"state":"MERGED"}]', 'MERGED'],
    ['[{"number":1,"state":"OPEN"}]', 'OPEN'],
    ['[{"number":1,"state":"CLOSED"}]', 'CLOSED'],
    ['[]', undefined],
    ['not json', undefined],
    ['[{"number":1,"state":"DRAFT"}]', undefined]
  ])('%s -> %s', (text, expected) => {
    expect(parsePrState(text)).toBe(expected);
  });
});

describe('parsePrHead', () => {
  it.each([
    ['[{"state":"MERGED","headRefOid":"abc"}]', 'abc'],
    ['[{"state":"MERGED","headRefOid":""}]', undefined],
    ['[{"state":"MERGED"}]', undefined],
    ['[]', undefined],
    ['not json', undefined]
  ])('%s -> %s', (text, expected) => {
    expect(parsePrHead(text)).toBe(expected);
  });
});

describe('parsePrDoneAt', () => {
  it.each([
    [
      '[{"mergedAt":"2026-12-01T10:00:00Z","closedAt":"2026-12-01T10:00:00Z"}]',
      '2026-12-01T10:00:00Z'
    ],
    [
      '[{"mergedAt":null,"closedAt":"2026-12-02T10:00:00Z"}]',
      '2026-12-02T10:00:00Z'
    ],
    [
      '[{"mergedAt":"0001-01-01T00:00:00Z","closedAt":"2026-12-02T10:00:00Z"}]',
      '2026-12-02T10:00:00Z'
    ],
    ['[{"mergedAt":null,"closedAt":null}]', undefined],
    ['[{"state":"OPEN"}]', undefined],
    ['[]', undefined],
    ['not json', undefined]
  ])('%s -> %s', (text, expected) => {
    expect(parsePrDoneAt(text)).toBe(expected);
  });
});

describe('parseDirty', () => {
  it('keeps the first column, which may be a space, and a rename with both its paths', () => {
    expect(
      parseDirty(
        ' M src/a.ts\0?? dist/\0R  new.ts\0old.ts\0C  copy.ts\0src.ts\0'
      )
    ).toEqual([
      { status: ' M', path: 'src/a.ts' },
      { status: '??', path: 'dist/' },
      { status: 'R ', path: 'new.ts', from: 'old.ts' },
      { status: 'C ', path: 'copy.ts', from: 'src.ts' }
    ]);
  });

  it('reads a non-ASCII name and a name with spaces as they are, unquoted', () => {
    expect(
      parseDirty('?? src/åäö.ts\0 M my notes.md\0R  b c.ts\0a b.ts\0')
    ).toEqual([
      { status: '??', path: 'src/åäö.ts' },
      { status: ' M', path: 'my notes.md' },
      { status: 'R ', path: 'b c.ts', from: 'a b.ts' }
    ]);
  });

  it('is empty for a clean tree', () => {
    expect(parseDirty('')).toEqual([]);
  });
});

describe('isBuildOutput', () => {
  it.each([
    ['??', 'dist/', true],
    ['??', 'dist/apps/x/main.js', true],
    ['??', 'tmp/', true],
    ['??', '.nx/', true],
    ['??', 'coverage/', true],
    ['??', 'test-output/', true],
    ['??', 'node_modules/', true],
    ['??', 'apps/x/node_modules/', true],
    ['??', 'libs/a/tsconfig.lib.tsbuildinfo', true],
    ['??', 'apps/x/dist/', false],
    ['??', 'libs/x/coverage/', false],
    ['??', 'e2e/fixtures/tmp/seed.ts', false],
    ['??', 'src/notes.ts', false],
    ['??', 'src/distance.ts', false],
    ['??', 'src/dist-notes/a.ts', false],
    [' M', 'dist/main.js', false],
    ['A ', 'dist/main.js', false]
  ])('%s %s -> %s', (status, path, expected) => {
    expect(isBuildOutput({ status, path })).toBe(expected);
  });
});

describe('changedPaths', () => {
  it('leaves out build output and lists both paths of a rename', () => {
    expect(
      changedPaths([
        { status: '??', path: 'dist/' },
        { status: ' M', path: 'dist/tracked.js' },
        { status: 'R ', path: 'new.ts', from: 'old.ts' },
        { status: '??', path: 'src/new.ts' }
      ])
    ).toEqual(['dist/tracked.js', 'old.ts', 'new.ts', 'src/new.ts']);
  });
});

describe('patches', () => {
  it('names the patch by ticket and day in the home .cdwr/pruned', () => {
    expect(
      patchFile(
        '/home/session',
        '/work/codeware-cod-1325',
        new Date('2026-12-31T23:30:00Z')
      )
    ).toBe('/home/session/.cdwr/pruned/COD-1325-2026-12-31.patch');
  });

  it('expires a patch after 30 days', () => {
    const now = new Date('2026-12-31T12:00:00Z');
    const days = (n: number) => now.getTime() - n * 24 * 60 * 60 * 1000;
    expect(patchExpired(days(29), now)).toBe(false);
    expect(patchExpired(days(31), now)).toBe(true);
  });
});

describe('pruneHandoff', () => {
  it.each([
    [{ AGENT_QUEUE_HOST: 'container' }, 1000, true],
    [{ AGENT_QUEUE_HOST: 'container' }, 1001, false],
    [{ AGENT_QUEUE_HOST: 'container' }, 0, false],
    [{ AGENT_QUEUE_HOST: 'container' }, -1, false],
    [{}, 1000, false],
    [{ AGENT_QUEUE_HOST: 'other' }, 1000, false]
  ])('%j as uid %i -> %s', (env, uid, expected) => {
    expect(pruneHandoff(env, uid)).toBe(expected);
  });
});

describe('handoffArgs', () => {
  const none = { dryRun: false, yes: false, json: false };
  it('is the sudo line for the script, with the flags it accepts only', () => {
    expect(handoffArgs(none)).toEqual([
      '-n',
      '-u',
      'session',
      '/opt/agent-host/worktree-prune.sh'
    ]);
    expect(handoffArgs({ dryRun: true, yes: true, json: true })).toEqual([
      '-n',
      '-u',
      'session',
      '/opt/agent-host/worktree-prune.sh',
      '--dry-run',
      '--yes',
      '--json'
    ]);
    expect(handoffArgs({ ...none, yes: true })).toEqual([
      '-n',
      '-u',
      'session',
      '/opt/agent-host/worktree-prune.sh',
      '--yes'
    ]);
  });
});

describe('pruneVerdict', () => {
  const now = new Date('2026-12-31T12:00:00Z');
  const base: Candidate = {
    path: '/w/codeware-cod-1',
    branch: 'b',
    missing: false,
    dirty: [],
    doneAt: '2026-12-30T12:00:00Z',
    tipIsPrHead: true
  };
  const src = { status: ' M', path: 'src/a.ts' };
  const build = { status: '??', path: 'dist/' };

  it.each([
    [{ pr: 'MERGED' as const }, 'remove', true],
    [{ pr: 'CLOSED' as const }, 'remove', false],
    [{ pr: 'OPEN' as const }, 'keep', undefined],
    [{}, 'keep', undefined],
    [{ pr: 'MERGED' as const, branch: undefined }, 'keep', undefined],
    [{ pr: 'MERGED' as const, missing: true }, 'keep', undefined],
    [{ pr: 'MERGED' as const, tipIsPrHead: false }, 'remove', false],
    [{ pr: 'MERGED' as const, dirty: [build] }, 'remove', true],
    [{ pr: 'CLOSED' as const, dirty: [build] }, 'remove', false],
    [{ pr: 'MERGED' as const, dirty: [src] }, 'keep', undefined]
  ])('%j -> %s', (patch, action, deleteBranch) => {
    const verdict = pruneVerdict({ ...base, ...patch }, now);
    expect(verdict.action).toBe(action);
    if (verdict.action === 'remove') {
      expect(verdict.deleteBranch).toBe(deleteBranch);
    }
    expect(verdict.reason).not.toBe('');
  });

  it('removes a clean tree without force or a patch', () => {
    expect(pruneVerdict({ ...base, pr: 'MERGED' }, now)).toEqual({
      action: 'remove',
      deleteBranch: true,
      reason: 'pull request merged',
      force: false,
      savePatch: false,
      dirty: []
    });
  });

  it('removes a tree with only build output by force, without a patch', () => {
    expect(
      pruneVerdict(
        {
          ...base,
          pr: 'MERGED',
          dirty: [build, { status: '??', path: 'a.tsbuildinfo' }]
        },
        now
      )
    ).toEqual({
      action: 'remove',
      deleteBranch: true,
      reason: 'pull request merged, only build output left',
      force: true,
      savePatch: false,
      dirty: []
    });
  });

  it('keeps a tracked modified file under dist, which is not build output', () => {
    const verdict = pruneVerdict(
      {
        ...base,
        pr: 'MERGED',
        dirty: [{ status: ' M', path: 'dist/main.js' }]
      },
      now
    );
    expect(verdict).toEqual({
      action: 'keep',
      reason: 'uncommitted changes, kept until 2027-01-06'
    });
  });

  it('keeps other changes until 7 days after the PR is done, with build output beside them', () => {
    const verdict = pruneVerdict(
      { ...base, pr: 'CLOSED', dirty: [build, src] },
      new Date('2027-01-06T11:59:59Z')
    );
    expect(verdict).toEqual({
      action: 'keep',
      reason: 'uncommitted changes, kept until 2027-01-06'
    });
  });

  it('removes with force and a patch of everything but build output once 7 days have passed', () => {
    expect(
      pruneVerdict(
        {
          ...base,
          pr: 'MERGED',
          dirty: [build, src, { status: '??', path: 'new.ts' }]
        },
        new Date('2027-01-06T12:00:00Z')
      )
    ).toEqual({
      action: 'remove',
      deleteBranch: true,
      reason: 'pull request merged, 2 uncommitted files saved as a patch',
      force: true,
      savePatch: true,
      dirty: ['src/a.ts', 'new.ts']
    });
  });

  it('keeps the branch of a closed PR when it removes with a patch', () => {
    const verdict = pruneVerdict(
      { ...base, pr: 'CLOSED', dirty: [src] },
      new Date('2027-02-01T00:00:00Z')
    );
    expect(verdict).toMatchObject({
      action: 'remove',
      deleteBranch: false,
      force: true,
      savePatch: true,
      reason:
        'pull request closed, 1 uncommitted file saved as a patch, branch kept'
    });
  });

  it.each([undefined, 'not a date'])(
    'keeps other changes for good with the done time %s',
    (doneAt) => {
      expect(
        pruneVerdict(
          { ...base, pr: 'MERGED', dirty: [src], doneAt },
          new Date('2030-01-01T00:00:00Z')
        )
      ).toEqual({ action: 'keep', reason: 'uncommitted changes' });
    }
  );
});
