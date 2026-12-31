import {
  ENV_COPIES,
  KEYCHAIN_CLIENT_ID_SERVICE,
  KEYCHAIN_CLIENT_SECRET_SERVICE,
  KEYCHAIN_SERVICE,
  LABEL,
  LINEAR_CLIENT_ID_ENV,
  LINEAR_CLIENT_SECRET_ENV,
  LINEAR_KEY_ENV,
  QUEUE_FILES,
  QUEUE_SOURCE_DIR,
  type QueueView,
  STALE_LOCK_MS,
  STALE_WATCH_MS,
  attendedLinearServer,
  attendedLinearServerCurrent,
  chatBudget,
  chatCapReached,
  chatCapSource,
  chatSpendForMonth,
  devlogSettings,
  dismissedGaps,
  domainTarget,
  drift,
  envCopiesFor,
  envWithheldFor,
  filesDrift,
  formatBlocked,
  formatChat,
  formatDeployHold,
  formatGaps,
  formatHeld,
  formatImplement,
  formatNext,
  formatParked,
  formatRefused,
  formatRenovate,
  formatRequests,
  formatTable,
  formatWatchSource,
  formatWatching,
  hostKind,
  implementBudget,
  implementCap,
  implementCapSource,
  installWork,
  installedEnv,
  lastImplementRun,
  lastSchedulerLine,
  latestRunLog,
  launchPath,
  limitedUntil,
  linearAuthSource,
  linearCredentialFiles,
  linearServerState,
  lockState,
  memoryDir,
  nodeMajor,
  parseAttended,
  parseCheck,
  parseDevlog,
  parseLaunchctlPrint,
  parseLinear,
  parseLoopPid,
  parseNotifyLevel,
  parseNotifyMuteUntil,
  parseQueueView,
  parseReview,
  parseSuggest,
  parseWatchSource,
  parseWatchState,
  plistPath,
  queueLimit,
  queuePaths,
  refineSettings,
  remoteCdwr,
  remoteListLogs,
  remoteLogFile,
  remoteReadLog,
  renderPlist,
  reviewSettings,
  schedulerHere,
  serviceTarget,
  spendForDay,
  suggestSettings,
  summarizeSchedulerLine,
  tailLines
} from './agent.logic';

// Real `launchctl print gui/501/se.codeware.agent-queue` output
const LAUNCHCTL_PRINT = `gui/501/se.codeware.agent-queue = {
	active count = 0
	path = /Users/hakans/Library/LaunchAgents/se.codeware.agent-queue.plist
	type = LaunchAgent
	state = not running

	program = /bin/zsh
	arguments = {
		/bin/zsh
		/Users/hakans/.claude/agent-queue/run.sh
	}

	stdout path = /Users/hakans/.claude/agent-queue/logs/launchd.log
	stderr path = /Users/hakans/.claude/agent-queue/logs/launchd.log
	inherited environment = {
		SSH_AUTH_SOCK => /var/run/com.apple.launchd.2888LC4ojo/Listeners
	}

	default environment = {
		PATH => /usr/bin:/bin:/usr/sbin:/sbin
	}

	environment = {
		OSLogRateLimit => 64
		XPC_SERVICE_NAME => se.codeware.agent-queue
	}

	domain = gui/501 [100002]
	asid = 100002
	minimum runtime = 10
	exit timeout = 5
	runs = 2
	last exit code = 0

	resource coalition = {
		ID = 292895
		type = resource
		state = active
		active count = 1
		name = se.codeware.agent-queue
	}

	jetsam coalition = {
		ID = 292896
		type = jetsam
		state = active
		active count = 1
		name = se.codeware.agent-queue
	}

	spawn type = daemon (3)
	jetsam priority = 40
	jetsam memory limit (active) = (unlimited)
	jetsam memory limit (inactive) = (unlimited)
	jetsamproperties category = daemon
	jetsam thread limit = 32
	cpumon = default
	run interval = 3600 seconds

	properties = inferred program
}
`;

describe('constants', () => {
  it('names the job, the keychain item and the queue files', () => {
    expect(LABEL).toBe('se.codeware.agent-queue');
    expect(KEYCHAIN_SERVICE).toBe('linear-agent-queue');
    expect(KEYCHAIN_CLIENT_ID_SERVICE).toBe('linear-agent-queue-client-id');
    expect(KEYCHAIN_CLIENT_SECRET_SERVICE).toBe(
      'linear-agent-queue-client-secret'
    );
    expect(LINEAR_KEY_ENV).toBe('AGENT_QUEUE_LINEAR_KEY');
    expect(LINEAR_CLIENT_ID_ENV).toBe('AGENT_QUEUE_LINEAR_CLIENT_ID');
    expect(LINEAR_CLIENT_SECRET_ENV).toBe('AGENT_QUEUE_LINEAR_CLIENT_SECRET');
    expect(QUEUE_SOURCE_DIR).toBe('tools/cdwr/agent-queue');
    expect(QUEUE_FILES).toEqual([
      'lib.sh',
      'waits.sh',
      'deploy-watch.sh',
      'triage.sh',
      'apply.sh',
      'daily.sh',
      'desk.sh',
      'platform.sh',
      'run.sh',
      'implement.sh',
      'chat.sh',
      'chat.jq',
      'github-app.sh',
      'checkin.sh',
      'watch.jq',
      'guard.jq',
      'notify.sh',
      'telemetry.sh',
      'plan-usage.sh',
      'plan-limits.jq',
      'deploy-gate.sh',
      'capabilities.sh',
      'capabilities.jq',
      'guard-config.sh',
      'linear-tools.txt',
      'hold-paths.txt'
    ]);
  });
});

describe('envCopiesFor', () => {
  it('copies both env files to an attended worktree', () => {
    expect(envCopiesFor({})).toEqual(ENV_COPIES);
    expect(envCopiesFor({ AGENT_QUEUE_SESSION_KIND: 'attended' })).toEqual(
      ENV_COPIES
    );
  });

  // The cdwr env holds the Supabase service key in the container (COD-657)
  it('leaves tools/cdwr/.env out of an implement session worktree', () => {
    expect(envCopiesFor({ AGENT_QUEUE_SESSION_KIND: 'implement' })).toEqual([
      'apps/cms/.env.local'
    ]);
  });

  // A worktree reused from an attended session loses its copy
  it('withholds the cdwr env from an implement session only', () => {
    expect(envWithheldFor({ AGENT_QUEUE_SESSION_KIND: 'implement' })).toEqual([
      'tools/cdwr/.env'
    ]);
    expect(envWithheldFor({})).toEqual([]);
  });
});

describe('linearAuthSource', () => {
  const app = {
    AGENT_QUEUE_LINEAR_CLIENT_ID: 'id',
    AGENT_QUEUE_LINEAR_CLIENT_SECRET: 'secret'
  };
  it.each([
    ['container', app, 'app-env'],
    ['container', { ...app, AGENT_QUEUE_LINEAR_KEY: 'k' }, 'app-env'],
    ['container', { AGENT_QUEUE_LINEAR_CLIENT_ID: 'id' }, 'none'],
    [
      'container',
      { AGENT_QUEUE_LINEAR_CLIENT_ID: 'id', AGENT_QUEUE_LINEAR_KEY: 'k' },
      'key-env'
    ],
    ['container', { AGENT_QUEUE_LINEAR_KEY: 'k' }, 'key-env'],
    ['container', { AGENT_QUEUE_LINEAR_KEY: '' }, 'none'],
    ['container', {}, 'none'],
    ['launchd', {}, 'keychain-possible'],
    ['launchd', { ...app, AGENT_QUEUE_LINEAR_KEY: 'k' }, 'keychain-possible'],
    [null, app, 'none']
  ] as const)('%s with %j -> %s', (host, env, expected) => {
    expect(linearAuthSource(host, env)).toBe(expected);
  });

  it.each([
    ['container', app, { app: true, key: true }, 'app-env'],
    ['container', {}, { app: true, key: true }, 'app-file'],
    [
      'container',
      { AGENT_QUEUE_LINEAR_CLIENT_ID: 'id' },
      { app: true, key: false },
      'app-file'
    ],
    [
      'container',
      { AGENT_QUEUE_LINEAR_KEY: 'k' },
      { app: true, key: false },
      'app-file'
    ],
    [
      'container',
      { AGENT_QUEUE_LINEAR_KEY: 'k' },
      { app: false, key: true },
      'key-env'
    ],
    ['container', {}, { app: false, key: true }, 'key-file'],
    ['container', {}, { app: false, key: false }, 'none'],
    ['launchd', {}, { app: true, key: true }, 'keychain-possible'],
    [null, {}, { app: true, key: true }, 'none']
  ] as const)('%s with %j and files %j -> %s', (host, env, files, expected) => {
    expect(linearAuthSource(host, env, files)).toBe(expected);
  });
});

describe('linearCredentialFiles', () => {
  it('falls back on the container paths', () => {
    expect(linearCredentialFiles({})).toEqual({
      app: '/run/agent/linear-app.env',
      key: '/run/agent/linear.key'
    });
  });

  it('takes the paths from the env', () => {
    expect(
      linearCredentialFiles({
        AGENT_QUEUE_LINEAR_APP_FILE: '/a/app.env',
        AGENT_QUEUE_LINEAR_KEY_FILE: '/a/key'
      })
    ).toEqual({ app: '/a/app.env', key: '/a/key' });
  });

  it('ignores empty values', () => {
    expect(linearCredentialFiles({ AGENT_QUEUE_LINEAR_APP_FILE: '' }).app).toBe(
      '/run/agent/linear-app.env'
    );
  });
});

describe('attendedLinearServer', () => {
  it('signs Linear calls with the installed lib.sh', () => {
    expect(attendedLinearServer('/h/.cdwr/agent-queue/lib.sh')).toEqual({
      type: 'http',
      url: 'https://mcp.linear.app/mcp',
      headersHelper: 'zsh /h/.cdwr/agent-queue/lib.sh header'
    });
  });

  it('quotes a path the shell would split, as lib.sh does', () => {
    expect(attendedLinearServer('/Users/Me Too/lib.sh').headersHelper).toBe(
      'zsh /Users/Me\\ Too/lib.sh header'
    );
  });
});

describe('attendedLinearServerCurrent', () => {
  const lib = '/h/.cdwr/agent-queue/lib.sh';
  it('is true when the server matches', () => {
    expect(
      attendedLinearServerCurrent(
        { mcpServers: { agent_linear: attendedLinearServer(lib) } },
        lib
      )
    ).toBe(true);
  });
  it.each([
    ['null', null],
    ['a string', 'x'],
    ['no servers', {}],
    ['another server', { mcpServers: { other: attendedLinearServer(lib) } }],
    [
      'another path',
      { mcpServers: { agent_linear: attendedLinearServer('/x/lib.sh') } }
    ],
    [
      'another url',
      {
        mcpServers: {
          agent_linear: { ...attendedLinearServer(lib), url: 'https://x' }
        }
      }
    ],
    ['a null server', { mcpServers: { agent_linear: null } }]
  ])('is false for %s', (_name, config) => {
    expect(attendedLinearServerCurrent(config, lib)).toBe(false);
  });
});

describe('linearServerState', () => {
  const lib = '/h/.cdwr/agent-queue/lib.sh';
  it.each([
    ['current', { mcpServers: { agent_linear: attendedLinearServer(lib) } }],
    [
      'stale',
      { mcpServers: { agent_linear: attendedLinearServer('/x/lib.sh') } }
    ],
    ['stale', { mcpServers: { agent_linear: null } }],
    ['missing', { mcpServers: { other: attendedLinearServer(lib) } }],
    ['missing', { mcpServers: null }],
    ['missing', undefined]
  ])('reads %s from %j', (expected, config) => {
    expect(linearServerState(config, lib)).toBe(expected);
  });
});

describe('hostKind', () => {
  it.each([
    ['darwin', {}, 'launchd'],
    ['darwin', { AGENT_QUEUE_HOST: 'container' }, 'container'],
    ['linux', { AGENT_QUEUE_HOST: 'container' }, 'container'],
    ['linux', {}, null],
    ['darwin', { AGENT_QUEUE_HOST: 'other' }, 'launchd']
  ] as const)('%s with %j -> %s', (platform, env, expected) => {
    expect(hostKind(platform, env)).toBe(expected);
  });
});

describe('queuePaths', () => {
  it('puts everything under the cdwr home, the plist under the user home', () => {
    expect(queuePaths('/h/.cdwr', '/h')).toEqual({
      home: '/h/.cdwr/agent-queue',
      script: '/h/.cdwr/agent-queue/run.sh',
      files: {
        'run.sh': '/h/.cdwr/agent-queue/run.sh',
        'implement.sh': '/h/.cdwr/agent-queue/implement.sh',
        'chat.sh': '/h/.cdwr/agent-queue/chat.sh',
        'chat.jq': '/h/.cdwr/agent-queue/chat.jq',
        'github-app.sh': '/h/.cdwr/agent-queue/github-app.sh',
        'checkin.sh': '/h/.cdwr/agent-queue/checkin.sh',
        'lib.sh': '/h/.cdwr/agent-queue/lib.sh',
        'waits.sh': '/h/.cdwr/agent-queue/waits.sh',
        'deploy-watch.sh': '/h/.cdwr/agent-queue/deploy-watch.sh',
        'triage.sh': '/h/.cdwr/agent-queue/triage.sh',
        'apply.sh': '/h/.cdwr/agent-queue/apply.sh',
        'daily.sh': '/h/.cdwr/agent-queue/daily.sh',
        'desk.sh': '/h/.cdwr/agent-queue/desk.sh',
        'platform.sh': '/h/.cdwr/agent-queue/platform.sh',
        'watch.jq': '/h/.cdwr/agent-queue/watch.jq',
        'guard.jq': '/h/.cdwr/agent-queue/guard.jq',
        'notify.sh': '/h/.cdwr/agent-queue/notify.sh',
        'telemetry.sh': '/h/.cdwr/agent-queue/telemetry.sh',
        'plan-usage.sh': '/h/.cdwr/agent-queue/plan-usage.sh',
        'plan-limits.jq': '/h/.cdwr/agent-queue/plan-limits.jq',
        'deploy-gate.sh': '/h/.cdwr/agent-queue/deploy-gate.sh',
        'capabilities.sh': '/h/.cdwr/agent-queue/capabilities.sh',
        'capabilities.jq': '/h/.cdwr/agent-queue/capabilities.jq',
        'guard-config.sh': '/h/.cdwr/agent-queue/guard-config.sh',
        'linear-tools.txt': '/h/.cdwr/agent-queue/linear-tools.txt',
        'hold-paths.txt': '/h/.cdwr/agent-queue/hold-paths.txt'
      },
      watchState: '/h/.cdwr/agent-queue/watch.json',
      paused: '/h/.cdwr/agent-queue/paused',
      notifyLevel: '/h/.cdwr/agent-queue/notify-level',
      notifyMuteUntil: '/h/.cdwr/agent-queue/notify-mute-until',
      mirror: '/h/.cdwr/agent-queue/mirror',
      lock: '/h/.cdwr/agent-queue/lock',
      implementLock: '/h/.cdwr/agent-queue/implement.lock',
      implementSpend: '/h/.cdwr/agent-queue/implement-spend.jsonl',
      limit: '/h/.cdwr/agent-queue/limit',
      implementCap: '/h/.cdwr/agent-queue/implement-cap',
      chatSpend: '/h/.cdwr/agent-queue/chat-spend.jsonl',
      chatCap: '/h/.cdwr/agent-queue/chat-cap',
      limitedUntil: '/h/.cdwr/agent-queue/limited-until.json',
      loopPid: '/h/.cdwr/agent-queue/loop.pid',
      runs: '/h/.cdwr/agent-queue/runs.jsonl',
      logs: '/h/.cdwr/agent-queue/logs',
      schedulerLog: '/h/.cdwr/agent-queue/logs/scheduler.log',
      launchdLog: '/h/.cdwr/agent-queue/logs/launchd.log',
      plist: '/h/Library/LaunchAgents/se.codeware.agent-queue.plist'
    });
  });
});

describe('parseNotifyLevel', () => {
  it.each([
    [undefined, 'urgent'],
    ['', 'urgent'],
    ['urgent', 'urgent'],
    ['action\n', 'action'],
    ['all', 'all'],
    ['junk', 'urgent']
  ] as const)('reads %j as %s', (text, level) => {
    expect(parseNotifyLevel(text)).toBe(level);
  });
});

describe('parseNotifyMuteUntil', () => {
  const now = new Date('2026-11-21T12:00:00Z');

  it.each([
    [undefined, undefined],
    ['', undefined],
    ['junk', undefined],
    ['2026-11-21T11:59:59Z', undefined],
    ['2026-11-21T12:00:00Z', undefined],
    ['2026-11-21T12:00:01Z\n', '2026-11-21T12:00:01Z'],
    ['2026-11-22T08:00:00.000Z', '2026-11-22T08:00:00.000Z'],
    // notify.sh reads only the UTC form, so an offset is no mute here either
    ['2026-11-22T08:00:00+01:00', undefined]
  ])('reads %j as %j', (text, until) => {
    expect(parseNotifyMuteUntil(text, now)).toBe(until);
  });
});

describe('lockState', () => {
  it.each([
    [undefined, false, 'free'],
    [undefined, true, 'free'],
    [5_000, false, 'held'],
    [STALE_LOCK_MS + 1, true, 'held'],
    [STALE_LOCK_MS + 1, false, 'stale']
  ] as const)('age %s, running %s is %s', (age, running, expected) => {
    expect(lockState(age, running)).toBe(expected);
  });
});

describe('targets', () => {
  it('builds the launchctl targets from the uid', () => {
    expect(serviceTarget(501)).toBe('gui/501/se.codeware.agent-queue');
    expect(domainTarget(501)).toBe('gui/501');
  });
});

const suggestDefaults = {
  budgetUsd: 10,
  hour: 6,
  days: 1,
  desk: 5,
  admin: 5,
  site: 5,
  code: 5,
  perRun: 8
};

describe('renderPlist', () => {
  const input = {
    script: '/h/.cdwr/agent-queue/run.sh',
    home: '/h/.cdwr/agent-queue',
    repo: '/w/codeware-agent',
    path: '/opt/homebrew/bin:/usr/bin',
    memoryDir: '/h/.claude/projects/-w-dev/memory',
    suggest: suggestDefaults,
    devlog: { budgetUsd: 5, days: 7 },
    review: { budgetUsd: 5, days: 1 },
    refine: { budgetUsd: 5, days: 7 }
  };

  it('describes the job', () => {
    const plist = renderPlist(input);
    expect(plist).toContain('<string>se.codeware.agent-queue</string>');
    expect(plist).toContain('<string>/bin/zsh</string>');
    expect(plist).toContain('<string>/h/.cdwr/agent-queue/run.sh</string>');
    expect(plist).toContain('<integer>600</integer>');
    // The backgrounded implement session outlives run.sh
    expect(plist).toContain('<key>AbandonProcessGroup</key>\n  <true/>');
    expect(plist).toContain(
      '<key>AGENT_QUEUE_IMPLEMENT_CAP_USD</key>\n    <string>40</string>'
    );
    expect(plist).toContain(
      '<key>AGENT_QUEUE_SUGGEST_BUDGET_USD</key>\n    <string>10</string>'
    );
    expect(plist).toContain(
      '<key>AGENT_QUEUE_SUGGEST_HOUR</key>\n    <string>6</string>'
    );
    expect(plist).toContain(
      '<key>AGENT_QUEUE_SUGGEST_DAYS</key>\n    <string>1</string>'
    );
    for (const lane of ['DESK', 'ADMIN', 'SITE', 'CODE']) {
      expect(plist).toContain(
        `<key>AGENT_QUEUE_SUGGEST_${lane}</key>\n    <string>5</string>`
      );
    }
    expect(plist).toContain(
      '<key>AGENT_QUEUE_SUGGEST_PER_RUN</key>\n    <string>8</string>'
    );
    expect(plist).toContain(
      '<key>AGENT_QUEUE_DEVLOG_BUDGET_USD</key>\n    <string>5</string>'
    );
    expect(plist).toContain(
      '<key>AGENT_QUEUE_DEVLOG_DAYS</key>\n    <string>7</string>'
    );
    expect(plist).toContain(
      '<key>AGENT_QUEUE_REVIEW_BUDGET_USD</key>\n    <string>5</string>'
    );
    expect(plist).toContain(
      '<key>AGENT_QUEUE_REVIEW_DAYS</key>\n    <string>1</string>'
    );
    expect(plist).toContain(
      '<key>AGENT_QUEUE_REFINE_BUDGET_USD</key>\n    <string>5</string>'
    );
    expect(plist).toContain(
      '<key>AGENT_QUEUE_REFINE_DAYS</key>\n    <string>7</string>'
    );
    expect(plist).toContain(
      '<key>AGENT_QUEUE_MEMORY_DIR</key>\n    <string>/h/.claude/projects/-w-dev/memory</string>'
    );
    expect(plist).toContain('<key>RunAtLoad</key>\n  <false/>');
    expect(plist).toContain(
      '<key>AGENT_QUEUE_HOME</key>\n    <string>/h/.cdwr/agent-queue</string>'
    );
    expect(plist).toContain(
      '<key>AGENT_QUEUE_REPO</key>\n    <string>/w/codeware-agent</string>'
    );
    expect(plist).toContain(
      '<key>PATH</key>\n    <string>/opt/homebrew/bin:/usr/bin</string>'
    );
    expect(
      plist.match(
        /<string>\/h\/\.cdwr\/agent-queue\/logs\/launchd\.log<\/string>/g
      )
    ).toHaveLength(2);
  });

  it('is deterministic', () => {
    expect(renderPlist(input)).toBe(renderPlist({ ...input }));
  });

  it('escapes XML in every value', () => {
    const plist = renderPlist({
      script: '/a&b/run.sh',
      home: '/<h>',
      repo: '/"r"',
      path: "/it's",
      memoryDir: '/m',
      suggest: suggestDefaults,
      devlog: { budgetUsd: 5, days: 7 },
      review: { budgetUsd: 5, days: 1 },
      refine: { budgetUsd: 5, days: 7 }
    });
    expect(plist).toContain('/a&amp;b/run.sh');
    expect(plist).toContain('/&lt;h&gt;');
    expect(plist).toContain('/&quot;r&quot;');
    expect(plist).toContain('/it&apos;s');
    expect(plist).not.toContain('/a&b');
  });
});

describe('parseLaunchctlPrint', () => {
  it('reads the top-level keys and ignores nested state', () => {
    expect(parseLaunchctlPrint(LAUNCHCTL_PRINT)).toEqual({
      running: false,
      runs: 2,
      lastExitCode: 0,
      script: '/Users/hakans/.claude/agent-queue/run.sh',
      intervalSeconds: 3600
    });
  });

  it('is running when the top-level state says so', () => {
    const text = LAUNCHCTL_PRINT.replace(
      '\tstate = not running',
      '\tstate = running'
    );
    expect(parseLaunchctlPrint(text).running).toBe(true);
  });

  it('leaves a non-numeric last exit code undefined', () => {
    const text = LAUNCHCTL_PRINT.replace(
      'last exit code = 0',
      'last exit code = (never exited)'
    );
    expect(parseLaunchctlPrint(text).lastExitCode).toBeUndefined();
  });

  it('is not running with nothing to read', () => {
    expect(parseLaunchctlPrint('')).toEqual({ running: false });
  });
});

describe('latestRunLog', () => {
  it.each([
    [
      ['2026-10-03_0800.log', '2026-10-04_0900.log', '2026-10-04_0800.log'],
      '2026-10-04_0900.log'
    ],
    [
      ['scheduler.log', 'launchd.log', '2026-10-04_0800.log'],
      '2026-10-04_0800.log'
    ],
    [['scheduler.log', 'launchd.log', 'x2026-10-04_0800.log'], undefined],
    [[], undefined]
  ])('%j -> %s', (names, expected) => {
    expect(latestRunLog(names)).toBe(expected);
  });
});

describe('lastSchedulerLine', () => {
  it.each([
    [
      '2026-10-04 08:00:01 skip: x\n2026-10-04 09:00:02 plan: COD-1 -> log\n\n',
      { at: '2026-10-04 09:00:02', message: 'plan: COD-1 -> log' }
    ],
    ['', undefined],
    ['not a log line\n', undefined]
  ])('%j', (text, expected) => {
    expect(lastSchedulerLine(text)).toEqual(expected);
  });
});

describe('tailLines', () => {
  it.each([
    ['a\nb\nc\n', 2, ['b', 'c']],
    ['a\nb\nc\n\n\n', 5, ['a', 'b', 'c']],
    ['a\nb', 1, ['b']],
    ['', 3, []]
  ])('%j last %i', (text, n, expected) => {
    expect(tailLines(text, n)).toEqual(expected);
  });
});

describe('launchPath', () => {
  it('puts the given dirs first and the system dirs after, without repeats', () => {
    expect(
      launchPath(['/opt/homebrew/bin', '/usr/bin', '/opt/homebrew/bin'])
    ).toBe('/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin');
  });

  it('is the system dirs alone for no dirs', () => {
    expect(launchPath([])).toBe('/usr/bin:/bin:/usr/sbin:/sbin');
  });
});

describe('drift', () => {
  it.each([
    [undefined, 'a', 'missing'],
    ['a', 'a', 'current'],
    ['a', 'b', 'stale']
  ] as const)('%s vs %s -> %s', (installed, source, expected) => {
    expect(drift(installed, source)).toBe(expected);
  });
});

describe('filesDrift', () => {
  const source = {
    'run.sh': 'a',
    'implement.sh': 'i',
    'chat.sh': 'ch',
    'chat.jq': 'cj',
    'github-app.sh': 'g',
    'checkin.sh': 'k',
    'lib.sh': 'c',
    'waits.sh': 'd',
    'deploy-watch.sh': 'dw',
    'triage.sh': 'tr',
    'apply.sh': 'ap',
    'daily.sh': 'da',
    'desk.sh': 'de',
    'platform.sh': 'pl',
    'watch.jq': 'b',
    'guard.jq': 'u',
    'notify.sh': 'n',
    'telemetry.sh': 't',
    'plan-usage.sh': 'pu',
    'plan-limits.jq': 'pl2',
    'deploy-gate.sh': 'q',
    'capabilities.sh': 'x1',
    'capabilities.jq': 'x2',
    'guard-config.sh': 'gc',
    'linear-tools.txt': 'l',
    'hold-paths.txt': 'h'
  };

  const all = {
    'run.sh': 'a',
    'implement.sh': 'i',
    'chat.sh': 'ch',
    'chat.jq': 'cj',
    'github-app.sh': 'g',
    'checkin.sh': 'k',
    'lib.sh': 'c',
    'waits.sh': 'd',
    'deploy-watch.sh': 'dw',
    'triage.sh': 'tr',
    'apply.sh': 'ap',
    'daily.sh': 'da',
    'desk.sh': 'de',
    'platform.sh': 'pl',
    'watch.jq': 'b',
    'guard.jq': 'u',
    'notify.sh': 'n',
    'telemetry.sh': 't',
    'plan-usage.sh': 'pu',
    'plan-limits.jq': 'pl2',
    'deploy-gate.sh': 'q',
    'capabilities.sh': 'x1',
    'capabilities.jq': 'x2',
    'guard-config.sh': 'gc',
    'linear-tools.txt': 'l',
    'hold-paths.txt': 'h'
  };

  it.each([
    [all, 'current'],
    [{ ...all, 'hold-paths.txt': undefined }, 'missing'],
    [{ ...all, 'linear-tools.txt': undefined }, 'missing'],
    [{ ...all, 'linear-tools.txt': 'x' }, 'stale'],
    [{ ...all, 'watch.jq': undefined }, 'missing'],
    [{ ...all, 'guard.jq': undefined }, 'missing'],
    [{ ...all, 'guard.jq': 'x' }, 'stale'],
    [{ ...all, 'lib.sh': undefined }, 'missing'],
    [{ ...all, 'implement.sh': undefined }, 'missing'],
    [{ ...all, 'waits.sh': undefined }, 'missing'],
    [{ ...all, 'deploy-watch.sh': undefined }, 'missing'],
    [{ ...all, 'github-app.sh': undefined }, 'missing'],
    [{ ...all, 'notify.sh': undefined }, 'missing'],
    [{ ...all, 'telemetry.sh': undefined }, 'missing'],
    [{ ...all, 'deploy-gate.sh': undefined }, 'missing'],
    [{ ...all, 'deploy-gate.sh': 'x' }, 'stale'],
    [{ ...all, 'capabilities.sh': undefined }, 'missing'],
    [{ ...all, 'capabilities.jq': 'y' }, 'stale'],
    [{ ...all, 'notify.sh': 'x' }, 'stale'],
    [{ ...all, 'telemetry.sh': 'x' }, 'stale'],
    [{ ...all, 'run.sh': undefined, 'watch.jq': 'x' }, 'missing'],
    [{ ...all, 'watch.jq': 'x' }, 'stale'],
    [{ ...all, 'implement.sh': 'x' }, 'stale'],
    [{ ...all, 'chat.sh': undefined }, 'missing'],
    [{ ...all, 'chat.sh': 'x' }, 'stale'],
    [{ ...all, 'chat.jq': undefined }, 'missing'],
    [{ ...all, 'chat.jq': 'x' }, 'stale'],
    [{ ...all, 'waits.sh': 'x' }, 'stale'],
    [{ ...all, 'deploy-watch.sh': 'x' }, 'stale'],
    [{ ...all, 'triage.sh': undefined }, 'missing'],
    [{ ...all, 'triage.sh': 'x' }, 'stale'],
    [{ ...all, 'apply.sh': undefined }, 'missing'],
    [{ ...all, 'apply.sh': 'x' }, 'stale'],
    [{ ...all, 'daily.sh': undefined }, 'missing'],
    [{ ...all, 'daily.sh': 'x' }, 'stale'],
    [{ ...all, 'desk.sh': undefined }, 'missing'],
    [{ ...all, 'desk.sh': 'x' }, 'stale'],
    [{ ...all, 'platform.sh': undefined }, 'missing'],
    [{ ...all, 'platform.sh': 'x' }, 'stale'],
    [{ ...all, 'github-app.sh': 'x' }, 'stale'],
    [{ ...all, 'lib.sh': 'x' }, 'stale'],
    [{ ...all, 'run.sh': 'x', 'watch.jq': undefined }, 'missing']
  ] as const)('%j -> %s', (installed, expected) => {
    expect(filesDrift(installed, source)).toBe(expected);
  });
});

describe('parseWatchState', () => {
  it.each([undefined, '', 'not json', '[]', '"x"', 'null', '{}'])(
    'reads %j as nothing',
    (text) => {
      expect(parseWatchState(text)).toEqual([]);
    }
  );

  it('keeps well-formed entries sorted by ticket number', () => {
    const text = JSON.stringify({
      'COD-525': { pr: 569, state: 'merged', removedAt: null },
      'COD-1000': { pr: 9, state: 'open' },
      'COD-524': { pr: 570, state: 'failing' }
    });
    expect(parseWatchState(text)).toEqual([
      { ticket: 'COD-524', pr: 570, state: 'failing' },
      { ticket: 'COD-525', pr: 569, state: 'merged' },
      { ticket: 'COD-1000', pr: 9, state: 'open' }
    ]);
  });

  it('drops entries with the wrong shape', () => {
    const text = JSON.stringify({
      'COD-1': { pr: '12', state: 'open' },
      'COD-2': { pr: 12, state: 'weird' },
      'COD-3': 'merged',
      'COD-4': { state: 'open' },
      'COD-5': { pr: 5, state: 'queued' }
    });
    expect(parseWatchState(text)).toEqual([
      { ticket: 'COD-5', pr: 5, state: 'queued' }
    ]);
  });
});

describe('formatWatching', () => {
  it('counts merged and lists open PRs', () => {
    expect(
      formatWatching([
        { ticket: 'COD-524', pr: 570, state: 'open' },
        { ticket: 'COD-525', pr: 569, state: 'open' },
        { ticket: 'COD-526', pr: 568, state: 'merged' }
      ])
    ).toBe('3 PRs: 2 open (COD-524 #570, COD-525 #569), 1 merged');
  });

  it('lists every unfinished state with ticket and PR', () => {
    expect(formatWatching([{ ticket: 'COD-9', pr: 4, state: 'failing' }])).toBe(
      '1 PR: 1 failing (COD-9 #4)'
    );
  });

  it('is empty for no entries', () => {
    expect(formatWatching([])).toBe('');
  });
});

describe('summarizeSchedulerLine', () => {
  it.each([
    [
      'watch: action COD-574 merged: hand-offs left: After deploy, run it',
      'watch · action COD-574 merged: hand-offs left'
    ],
    [
      'watch: action COD-524: PR #570 has failing checks',
      'watch · action COD-524: PR #570 has failing checks'
    ],
    [
      'watch: action COD-524: PR #570 left the merge queue (merge conflict)',
      'watch · action COD-524: PR #570 left the merge queue (merge conflic…'
    ],
    [
      'watch: info COD-524: PR #570 merged',
      'watch · info COD-524: PR #570 merged'
    ],
    [
      'implement: warn: could not settle the spend ledger',
      'implement warn · could not settle the spend ledger'
    ],
    ['plan: COD-579 → /path/log', 'plan · COD-579 → /path/log'],
    [
      'attended: session polling · idle: waits on something',
      'attended · session polling'
    ],
    [
      'implement: fail: claude exited 1 (see /x.log)',
      'implement fail · claude exited 1 (see /x.log)'
    ],
    ['implement: done: COD-579 ($2.10)', 'implement done · COD-579 ($2.10)'],
    [
      'implement: untried: COD-1 answered · x',
      'implement untried · COD-1 answered: x'
    ],
    [
      'plan: COD-579 COD-580 → /very/long/path/to/the/logs/2026-10-16_1200.log',
      'plan · COD-579 COD-580 → /very/long/path/to/the/logs/2026-10-16_12…'
    ],
    [
      'fail: SHA-256 mismatch for COD-579; not starting',
      'fail · SHA-256 mismatch for COD-579; not starting'
    ],
    [
      'warn: watch: could not read PR #570 (COD-524)',
      'warn · watch · could not read PR #570 (COD-524)'
    ],
    [
      'warn: watch: watch.jq failed on COD-524)',
      'warn · watch · watch.jq failed on COD-524'
    ],
    [
      'warn: watch: watch.jq failed on COD-627 (jq: error: merged_next/2 is not defined)',
      'warn · watch · watch.jq failed on COD-627'
    ],
    [
      'warn: watch failed (watch.jq failed (jq: error: prune/1 is not defined))',
      'warn · watch failed'
    ],
    [
      'warn: attended: watch.jq failed (jq: error: attended/4 is not defined)',
      'warn · attended'
    ],
    [
      'warn: attended: watch.jq failed (jq: error (at <stdin>:0): Cannot index array with "COD-12")',
      'warn · attended'
    ],
    ['', '']
  ])('%j -> %j', (message, expected) => {
    expect(summarizeSchedulerLine(message)).toBe(expected);
  });

  it('cuts a long detail', () => {
    const out = summarizeSchedulerLine(`note: ${'x'.repeat(100)}`);
    expect(out).toBe(`note · ${'x'.repeat(59)}…`);
  });
});

describe('parseCheck', () => {
  it.each([
    ['idle: nothing to plan', 'idle', []],
    ['would plan one of: COD-1 COD-2 ', 'ready', ['COD-1', 'COD-2']],
    ['would plan COD-3', 'ready', ['COD-3']],
    [
      'idle: nothing to plan, every ready ticket is held (COD-1 by bc765212)',
      'idle',
      []
    ],
    ['busy: a run is in progress', 'busy', []],
    [
      'skip: no Linear API key in Keychain (service linear-agent-queue)',
      'skip',
      []
    ],
    ['something else', 'unknown', []],
    ['', 'unknown', []]
  ])('%j -> %s', (line, kind, tickets) => {
    const result = parseCheck(line);
    expect(result.kind).toBe(kind);
    expect(result.tickets).toEqual(tickets);
    expect(result.text).toBe(line.trim());
  });
});

describe('parseAttended', () => {
  it.each([
    ['running: COD-545 · step 4 of 5', 'running', 'COD-545'],
    ['running: COD-545', 'running', 'COD-545'],
    ['run now: COD-543 answered', 'run', 'COD-543'],
    ['run now: COD-544 review feedback', 'run', 'COD-544'],
    ['run now: COD-548 review feedback (Copilot review)', 'run', 'COD-548'],
    ['run now: COD-9 merged comment', 'run', 'COD-9'],
    ['run now: COD-546 ready', 'run', 'COD-546'],
    ['run now: take over COD-540 (claim 3 h old)', 'run', 'COD-540'],
    ['run now: take over COD-540 (no claim)', 'run', 'COD-540'],
    [
      'idle: waits on COD-1 input, COD-2 PR, COD-3 hand-offs; limit 3/5',
      'idle',
      undefined
    ],
    ['idle: nothing waiting; limit 0/5', 'idle', undefined],
    ['garbage', 'unknown', undefined],
    ['', 'unknown', undefined]
  ])('%j -> %s', (line, kind, ticket) => {
    const result = parseAttended(line);
    expect(result.kind).toBe(kind);
    expect(result.ticket).toBe(ticket);
    expect(result.text).toBe(line.trim());
  });
});

describe('parseLinear', () => {
  it.each([
    ['ok (key)', 'ok', 'ok, key mode'],
    ['ok (connector)', 'ok', 'ok, connector mode'],
    [
      "missing (key: Linear's MCP answered 401)",
      'missing',
      "key: Linear's MCP answered 401"
    ],
    [
      'missing (connector: the claude.ai Linear connector is not connected)',
      'missing',
      'connector: the claude.ai Linear connector is not connected'
    ],
    ['garbage', 'unknown', 'garbage'],
    ['', 'unknown', '']
  ])('%j -> %s', (line, kind, text) => {
    expect(parseLinear(line)).toEqual({ kind, text });
  });
});

describe('parseSuggest', () => {
  it.each([
    [
      'due (want desk:5,admin:3,site:0,code:0; open desk:0,admin:2,site:5,code:5)',
      'due'
    ],
    ['due (open 4)', 'due'],
    ['done today', 'done'],
    ['not before 06:00', 'early'],
    ['skipped, every lane full (open desk:5,admin:5,site:5,code:5)', 'skipped'],
    ['skipped, 5 ideas open', 'skipped'],
    ['off', 'off'],
    ['due (focus dx)', 'unknown'],
    ['garbage', 'unknown'],
    ['', 'unknown']
  ])('%j -> %s', (line, kind) => {
    const result = parseSuggest(line);
    expect(result.kind).toBe(kind);
    expect(result.text).toBe(line.trim());
  });
});

describe('parseReview', () => {
  it.each([
    ['due', 'due'],
    ['requested', 'requested'],
    ['ran today', 'done'],
    ['done, next in 1 day(s)', 'done'],
    ['not before 06:00', 'early'],
    ['off', 'off'],
    ['garbage', 'unknown'],
    ['', 'unknown']
  ])('%j -> %s', (line, kind) => {
    expect(parseReview(line)).toEqual({ kind, text: line.trim() });
  });
});

describe('parseDevlog', () => {
  it.each([
    ['due', 'due'],
    ['done, next in 6 day(s)', 'done'],
    ['not before 06:00', 'early'],
    ['off', 'off'],
    ['garbage', 'unknown'],
    ['', 'unknown']
  ])('%j -> %s', (line, kind) => {
    expect(parseDevlog(line)).toEqual({ kind, text: line.trim() });
  });
});

describe('reviewSettings', () => {
  it('defaults to $5 a day', () => {
    expect(reviewSettings({})).toEqual({ budgetUsd: 5, days: 1 });
  });

  it('reads the environment, 0 days switching it off', () => {
    expect(
      reviewSettings({
        AGENT_QUEUE_REVIEW_BUDGET_USD: '3',
        AGENT_QUEUE_REVIEW_DAYS: '0'
      })
    ).toEqual({ budgetUsd: 3, days: 0 });
  });

  it('rejects a bad value', () => {
    expect(() => reviewSettings({ AGENT_QUEUE_REVIEW_DAYS: 'daily' })).toThrow(
      'AGENT_QUEUE_REVIEW_DAYS'
    );
  });
});

describe('refineSettings', () => {
  it('defaults to $5 a week', () => {
    expect(refineSettings({})).toEqual({ budgetUsd: 5, days: 7 });
  });

  it('reads the environment, 0 days switching it off', () => {
    expect(
      refineSettings({
        AGENT_QUEUE_REFINE_BUDGET_USD: '3',
        AGENT_QUEUE_REFINE_DAYS: '0'
      })
    ).toEqual({ budgetUsd: 3, days: 0 });
  });

  it('rejects a bad value', () => {
    expect(() => refineSettings({ AGENT_QUEUE_REFINE_DAYS: 'weekly' })).toThrow(
      'AGENT_QUEUE_REFINE_DAYS'
    );
  });
});

describe('devlogSettings', () => {
  it('defaults without the environment', () => {
    expect(devlogSettings({})).toEqual({ budgetUsd: 5, days: 7 });
  });

  it('takes the environment, 0 days switching it off', () => {
    expect(
      devlogSettings({
        AGENT_QUEUE_DEVLOG_BUDGET_USD: '3',
        AGENT_QUEUE_DEVLOG_DAYS: '0'
      })
    ).toEqual({ budgetUsd: 3, days: 0 });
  });

  it('names the variable that is not a non-negative integer', () => {
    expect(() => devlogSettings({ AGENT_QUEUE_DEVLOG_DAYS: 'weekly' })).toThrow(
      'AGENT_QUEUE_DEVLOG_DAYS'
    );
    expect(() =>
      devlogSettings({ AGENT_QUEUE_DEVLOG_BUDGET_USD: '-1' })
    ).toThrow('AGENT_QUEUE_DEVLOG_BUDGET_USD');
  });
});

describe('suggestSettings', () => {
  it('defaults without the environment', () => {
    expect(suggestSettings({})).toEqual(suggestDefaults);
  });

  it('takes the environment, 0 days switching it off', () => {
    expect(
      suggestSettings({
        AGENT_QUEUE_SUGGEST_BUDGET_USD: '3',
        AGENT_QUEUE_SUGGEST_HOUR: '7',
        AGENT_QUEUE_SUGGEST_DAYS: '0'
      })
    ).toEqual({ ...suggestDefaults, budgetUsd: 3, hour: 7, days: 0 });
  });

  it('takes the lane quotas and the per-run cap, 0 switching a lane off', () => {
    expect(
      suggestSettings({
        AGENT_QUEUE_SUGGEST_DESK: '0',
        AGENT_QUEUE_SUGGEST_ADMIN: '2',
        AGENT_QUEUE_SUGGEST_SITE: '3',
        AGENT_QUEUE_SUGGEST_CODE: '4',
        AGENT_QUEUE_SUGGEST_PER_RUN: '6'
      })
    ).toEqual({
      ...suggestDefaults,
      desk: 0,
      admin: 2,
      site: 3,
      code: 4,
      perRun: 6
    });
    expect(() => suggestSettings({ AGENT_QUEUE_SUGGEST_SITE: 'many' })).toThrow(
      'AGENT_QUEUE_SUGGEST_SITE'
    );
  });

  it('names the variable that is not a non-negative integer', () => {
    expect(() =>
      suggestSettings({ AGENT_QUEUE_SUGGEST_DAYS: 'weekly' })
    ).toThrow('AGENT_QUEUE_SUGGEST_DAYS');
    expect(() => suggestSettings({ AGENT_QUEUE_SUGGEST_HOUR: '-1' })).toThrow(
      'AGENT_QUEUE_SUGGEST_HOUR'
    );
  });

  it('keeps the hour within a day', () => {
    expect(() => suggestSettings({ AGENT_QUEUE_SUGGEST_HOUR: '24' })).toThrow(
      'AGENT_QUEUE_SUGGEST_HOUR'
    );
    expect(suggestSettings({ AGENT_QUEUE_SUGGEST_HOUR: '23' }).hour).toBe(23);
  });
});

describe('installedEnv', () => {
  it('reads the suggest values and the memory directory the plist carries', () => {
    const plist = renderPlist({
      script: '/h/.cdwr/agent-queue/run.sh',
      home: '/h/.cdwr/agent-queue',
      repo: '/w/codeware-agent',
      path: '/opt/homebrew/bin:/usr/bin',
      memoryDir: '/h/.claude/projects/-w-dev/memory',
      suggest: { ...suggestDefaults, budgetUsd: 3, hour: 7, days: 0 },
      devlog: { budgetUsd: 5, days: 7 },
      review: { budgetUsd: 5, days: 1 },
      refine: { budgetUsd: 5, days: 7 }
    });
    expect(installedEnv(plist)).toMatchObject({
      AGENT_QUEUE_SUGGEST_BUDGET_USD: '3',
      AGENT_QUEUE_SUGGEST_HOUR: '7',
      AGENT_QUEUE_SUGGEST_DAYS: '0',
      AGENT_QUEUE_MEMORY_DIR: '/h/.claude/projects/-w-dev/memory'
    });
    expect(Object.keys(installedEnv(plist))).not.toContain('PATH');
  });

  it('is empty for no plist', () => {
    expect(installedEnv('')).toEqual({});
  });
});

describe('memoryDir', () => {
  it('names the project directory after the repo path', () => {
    expect(memoryDir('/Users/h', '/Users/h/Work/gh-repos/codeware-dev')).toBe(
      '/Users/h/.claude/projects/-Users-h-Work-gh-repos-codeware-dev/memory'
    );
  });

  it('replaces every character that is not a letter or digit', () => {
    expect(memoryDir('/Users/h', '/Users/h/Work/my.repo_x')).toBe(
      '/Users/h/.claude/projects/-Users-h-Work-my-repo-x/memory'
    );
  });
});

const EMPTY_VIEW: QueueView = {
  at: '2026-10-11T17:04:38Z',
  limit: { used: 0, max: 5 },
  session: null,
  next: [],
  held: { tickets: [], free: [] },
  blocked: [],
  refused: [],
  deployHold: [],
  parked: [],
  renovate: [],
  audit: [],
  tree: [],
  requests: [],
  table: { before: [], after: [], label: [] }
};

const FILLED_VIEW: QueueView = {
  ...EMPTY_VIEW,
  session: {
    state: 'alive',
    detail: 'working',
    id: 'abc',
    ticket: 'COD-1',
    lastSeen: '2026-10-11T17:00:00Z'
  },
  next: [
    { ticket: 'COD-1', reason: 'resume', detail: 'step 2' },
    { ticket: 'COD-2', reason: 'answered', detail: null }
  ],
  held: {
    tickets: ['COD-9', 'COD-8'],
    free: [
      { action: 'review', ticket: 'COD-1', pr: 5 },
      { action: 'wait', ticket: 'COD-6', pr: 9 },
      { action: 'limit', value: 3 }
    ]
  },
  blocked: [
    { ticket: 'COD-702', blockers: ['COD-701'] },
    { ticket: 'COD-710', blockers: ['COD-703', 'COD-704'] }
  ],
  refused: [
    { ticket: 'COD-11', reason: 'agent:ready set by the app' },
    { ticket: 'COD-12', reason: 'agent:ready set by the app' }
  ],
  deployHold: ['COD-13', 'COD-14'],
  parked: [
    {
      ticket: 'COD-6',
      wait: 'ci',
      pr: 9,
      since: '2026-10-11T16:20:00Z',
      resolved: true,
      outcome: 'success'
    },
    {
      ticket: 'COD-7',
      wait: 'copilot',
      pr: 12,
      since: '2026-10-11T16:40:00Z',
      resolved: false,
      outcome: null
    }
  ],
  renovate: [
    {
      pr: 662,
      title: 'Update dependency zod',
      state: 'tended',
      ticket: 'COD-740'
    },
    { pr: 754, title: 'Update dependency vite', state: 'failing', ticket: null }
  ],
  table: {
    before: [
      { ticket: 'COD-4', kind: 'plan' },
      { ticket: 'COD-5', kind: 'question' }
    ],
    after: [
      { ticket: 'COD-3', kind: 'pr', pr: 7, before: [] },
      { ticket: 'COD-2', kind: 'handoffs', items: ['a', 'b'] }
    ],
    label: [
      { ticket: 'COD-8', parent: 'COD-100', blockers: ['COD-3'] },
      { ticket: 'COD-9', parent: 'COD-100', blockers: ['COD-2', 'COD-3'] }
    ]
  }
};

describe('parseQueueView', () => {
  it('reads a valid view', () => {
    expect(parseQueueView(JSON.stringify(FILLED_VIEW))).toEqual(FILLED_VIEW);
    expect(parseQueueView(JSON.stringify(EMPTY_VIEW))).toEqual(EMPTY_VIEW);
  });

  it('reads the merge checks and plan approved reasons', () => {
    const next = [
      { ticket: 'COD-5', reason: 'merge checks', detail: '2 left' },
      { ticket: 'COD-6', reason: 'plan approved', detail: null }
    ];
    expect(
      parseQueueView(JSON.stringify({ ...EMPTY_VIEW, next }))?.next
    ).toEqual(next);
  });

  it('reads a view from before parked existed', () => {
    const { parked: _parked, ...old } = EMPTY_VIEW;
    expect(parseQueueView(JSON.stringify(old))).toEqual(EMPTY_VIEW);
  });

  it('reads a view from before refused existed', () => {
    const { refused: _refused, ...old } = EMPTY_VIEW;
    expect(parseQueueView(JSON.stringify(old))).toEqual(EMPTY_VIEW);
  });

  it('reads a view from before deployHold existed', () => {
    const { deployHold: _deployHold, ...old } = EMPTY_VIEW;
    expect(parseQueueView(JSON.stringify(old))).toEqual(EMPTY_VIEW);
  });

  it('reads a view from before renovate existed', () => {
    const { renovate: _renovate, ...old } = EMPTY_VIEW;
    expect(parseQueueView(JSON.stringify(old))).toEqual(EMPTY_VIEW);
  });

  it('reads renovate next items and PR held entries', () => {
    const view = parseQueueView(
      JSON.stringify({
        ...EMPTY_VIEW,
        next: [{ ticket: 'PR 754', reason: 'renovate', detail: 'failing' }],
        held: { tickets: ['PR 754'], free: [] }
      })
    );
    expect(formatNext(view!)).toBe('PR 754 renovate (failing)');
    expect(formatHeld(view!)).toBe('PR 754');
  });

  it('reads a view from before label existed', () => {
    const { label: _label, ...table } = EMPTY_VIEW.table;
    expect(parseQueueView(JSON.stringify({ ...EMPTY_VIEW, table }))).toEqual(
      EMPTY_VIEW
    );
  });

  // The desk keeps the rest of the view too; one bad entry must not cost the status its queue
  it('drops a malformed label entry alone and keeps a null parent', () => {
    const view = parseQueueView(
      JSON.stringify({
        ...EMPTY_VIEW,
        table: {
          ...EMPTY_VIEW.table,
          label: [
            { ticket: 'COD-8', parent: null, blockers: ['COD-3'] },
            { ticket: 42 }
          ]
        }
      })
    );
    expect(view?.table.label).toEqual([
      { ticket: 'COD-8', parent: null, blockers: ['COD-3'] }
    ]);
    expect(formatTable(view!)).toBe('label: COD-8');
  });

  it('is undefined for malformed JSON', () => {
    expect(parseQueueView('{"at": ')).toBeUndefined();
    expect(parseQueueView('')).toBeUndefined();
  });

  it('is undefined for the wrong shape', () => {
    expect(parseQueueView('[]')).toBeUndefined();
    expect(parseQueueView('null')).toBeUndefined();
    expect(parseQueueView(JSON.stringify({ ...EMPTY_VIEW, limit: 5 }))).toBe(
      undefined
    );
    expect(
      parseQueueView(
        JSON.stringify({
          ...EMPTY_VIEW,
          held: { tickets: [], free: [{ action: 'nap' }] }
        })
      )
    ).toBeUndefined();
  });
});

describe('formatNext', () => {
  it('lists ticket, reason and detail', () => {
    expect(formatNext(FILLED_VIEW)).toBe(
      'COD-1 resume (step 2), COD-2 answered'
    );
  });

  it('says nothing when empty', () => {
    expect(formatNext(EMPTY_VIEW)).toBe('nothing');
  });

  it.each([
    [['COD-1023'], 'COD-1024 ready · after COD-1023'],
    [['COD-1023', 'COD-1024'], 'COD-1024 ready · after COD-1023 and COD-1024'],
    [
      ['COD-1023', 'COD-1024', 'COD-1025'],
      'COD-1024 ready · after COD-1023, COD-1024 and COD-1025'
    ],
    [[], 'COD-1024 ready · after its blockers']
  ])('names the blockers %j', (tickets, expected) => {
    const view = parseQueueView(
      JSON.stringify({
        ...EMPTY_VIEW,
        next: [
          {
            ticket: 'COD-1024',
            reason: 'ready',
            detail: null,
            waitsFor: { kind: 'blocker', tickets }
          }
        ]
      })
    );
    expect(view).toBeDefined();
    expect(formatNext(view!)).toBe(expected);
  });
});

describe('formatHeld', () => {
  it('lists held tickets and what frees a slot', () => {
    expect(formatHeld(FILLED_VIEW)).toBe(
      'COD-9, COD-8; free a slot: review COD-1 (#5), wait COD-6 (#9), limit=3'
    );
  });

  it('leaves out the PR when unknown and the slots when none', () => {
    expect(
      formatHeld({
        ...EMPTY_VIEW,
        held: {
          tickets: ['COD-9'],
          free: [{ action: 'review', ticket: 'COD-3', pr: null }]
        }
      })
    ).toBe('COD-9; free a slot: review COD-3');
    expect(
      formatHeld({ ...EMPTY_VIEW, held: { tickets: ['COD-9'], free: [] } })
    ).toBe('COD-9');
  });

  it('says nothing when empty', () => {
    expect(formatHeld(EMPTY_VIEW)).toBe('nothing');
  });
});

describe('formatBlocked', () => {
  it('names each ticket and the blockers it waits on', () => {
    expect(formatBlocked(FILLED_VIEW)).toBe(
      'COD-702 after COD-701; COD-710 after COD-703, COD-704'
    );
  });

  it('says nothing when empty', () => {
    expect(formatBlocked(EMPTY_VIEW)).toBe('nothing');
  });
});

describe('audit and tree in the queue view', () => {
  const gap = {
    id: 'COD-5:label-on-closed',
    ticket: 'COD-5',
    kind: 'label-on-closed',
    what: 'COD-5 is Done but still agent:ready',
    fix: 'Remove the label'
  };
  const leaf = {
    ticket: 'COD-5',
    title: 'T',
    state: 'completed',
    label: 'agent:ready',
    pr: null,
    blockers: [],
    gaps: ['label-on-closed']
  };

  it('reads a view without them as empty', () => {
    const { audit: _a, tree: _t, ...old } = EMPTY_VIEW;
    expect(parseQueueView(JSON.stringify(old))).toEqual(EMPTY_VIEW);
  });

  it('reads the audit and the tree', () => {
    const tree = [{ ...leaf, children: [{ ...leaf, children: [] }] }];
    const view = parseQueueView(
      JSON.stringify({ ...EMPTY_VIEW, audit: [gap], tree })
    );
    expect(view?.audit).toEqual([gap]);
    expect(view?.tree).toEqual(tree);
  });

  it('drops a malformed entry alone', () => {
    const view = parseQueueView(
      JSON.stringify({ ...EMPTY_VIEW, audit: [gap, { id: 1 }], tree: ['x'] })
    );
    expect(view?.audit).toEqual([gap]);
    expect(view?.tree).toEqual([]);
  });

  it('formats one line per gap, nothing when empty', () => {
    expect(formatGaps({ ...EMPTY_VIEW, audit: [gap] })).toEqual([
      'COD-5 label-on-closed: COD-5 is Done but still agent:ready. Remove the label'
    ]);
    expect(formatGaps(EMPTY_VIEW)).toEqual([]);
  });

  it('leaves candidate gaps out of the Gaps lines', () => {
    expect(
      formatGaps({
        ...EMPTY_VIEW,
        audit: [{ ...gap, id: 'COD-6:untouched', candidate: true }, gap]
      })
    ).toHaveLength(1);
  });

  describe('dismissed gaps', () => {
    const dismissed = {
      ...gap,
      id: 'COD-6:label-on-closed',
      ticket: 'COD-6',
      dismissed: { at: '2026-12-08T10:00:00Z', actor: 'mac', note: 'known' }
    };

    it('reads the dismissal and a null note', () => {
      const withNull = {
        ...dismissed,
        dismissed: { at: '2026-12-08T10:00:00Z', actor: 'mac', note: null }
      };
      const view = parseQueueView(
        JSON.stringify({ ...EMPTY_VIEW, audit: [dismissed, withNull, gap] })
      );
      expect(view?.audit).toEqual([dismissed, withNull, gap]);
    });

    it('leaves dismissed gaps out of the Gaps lines', () => {
      expect(formatGaps({ ...EMPTY_VIEW, audit: [dismissed, gap] })).toEqual([
        'COD-5 label-on-closed: COD-5 is Done but still agent:ready. Remove the label'
      ]);
      expect(formatGaps({ ...EMPTY_VIEW, audit: [dismissed] })).toEqual([]);
    });

    it('counts the dismissed gaps, candidates left out', () => {
      const candidate = {
        ...dismissed,
        id: 'COD-7:untouched',
        ticket: 'COD-7',
        candidate: true
      };
      expect(
        dismissedGaps({
          ...EMPTY_VIEW,
          audit: [dismissed, candidate, gap, { ...dismissed, id: 'COD-8:x' }]
        })
      ).toBe(2);
      expect(dismissedGaps({ ...EMPTY_VIEW, audit: [gap] })).toBe(0);
      expect(dismissedGaps(EMPTY_VIEW)).toBe(0);
    });
  });
});

describe('requests in the queue view', () => {
  const request: QueueView['requests'][number] = {
    ticket: 'COD-7',
    title: 'A ticket',
    at: '2026-11-29T10:00:00.000Z',
    why: 'Needs a label',
    items: [
      {
        n: 1,
        kind: 'label',
        target: 'COD-8',
        label: 'agent:ready',
        action: 'Set agent:ready',
        reason: 'Plan is done',
        at: '2026-11-29T10:00:00.000Z'
      },
      { kind: 'do', target: null, action: 'Rotate the key', reason: null }
    ]
  };

  it('parses requests, defaults to none and drops a malformed entry alone', () => {
    expect(parseQueueView(JSON.stringify(EMPTY_VIEW))?.requests).toEqual([]);
    const view = parseQueueView(
      JSON.stringify({ ...EMPTY_VIEW, requests: [request, { ticket: 1 }] })
    );
    expect(view?.requests).toEqual([request]);
  });

  it('formats one line per open item, nothing when empty', () => {
    expect(formatRequests({ ...EMPTY_VIEW, requests: [request] })).toEqual([
      'COD-7  Set agent:ready · Plan is done',
      'COD-7  Rotate the key'
    ]);
    expect(formatRequests(EMPTY_VIEW)).toEqual([]);
  });
});

describe('formatRefused', () => {
  it('names each ticket with its reason', () => {
    expect(formatRefused(FILLED_VIEW)).toBe(
      'COD-11 (agent:ready set by the app), COD-12 (agent:ready set by the app)'
    );
  });

  it('says nothing when empty', () => {
    expect(formatRefused(EMPTY_VIEW)).toBe('nothing');
  });
});

describe('formatDeployHold', () => {
  it('names each ticket', () => {
    expect(formatDeployHold(FILLED_VIEW)).toBe('COD-13, COD-14');
  });

  it('says nothing when empty', () => {
    expect(formatDeployHold(EMPTY_VIEW)).toBe('nothing');
  });
});

describe('formatParked', () => {
  it('lists the waits, marking resolved ones', () => {
    expect(formatParked(FILLED_VIEW)).toBe(
      'COD-6 ci PR #9 since 16:20Z (resolved: success), COD-7 copilot PR #12 since 16:40Z'
    );
  });

  it('says nothing when empty', () => {
    expect(formatParked(EMPTY_VIEW)).toBe('nothing');
  });
});

describe('formatRenovate', () => {
  it('names each PR with its state, title and tender', () => {
    expect(formatRenovate(FILLED_VIEW)).toBe(
      'PR #662 tended by COD-740 · Update dependency zod; PR #754 failing · Update dependency vite'
    );
  });

  it('says nothing when empty', () => {
    expect(formatRenovate(EMPTY_VIEW)).toBe('nothing');
  });
});

describe('formatTable', () => {
  it('lists what waits before and after', () => {
    expect(formatTable(FILLED_VIEW)).toBe(
      'before: COD-4 plan, COD-5 question · after: COD-3 PR #7, COD-2 hand-offs (2) · label: COD-8 (COD-100), COD-9 (COD-100)'
    );
  });

  it('counts the steps due before the merge on a PR', () => {
    expect(
      formatTable({
        ...EMPTY_VIEW,
        table: {
          before: [],
          after: [{ ticket: 'COD-3', kind: 'pr', pr: 7, before: ['a', 'b'] }],
          label: []
        }
      })
    ).toBe('after: COD-3 PR #7 (2 before merge)');
  });

  it('lists only the sub-issues to label', () => {
    expect(
      formatTable({
        ...EMPTY_VIEW,
        table: {
          before: [],
          after: [],
          label: [{ ticket: 'COD-8', parent: 'COD-100', blockers: ['COD-3'] }]
        }
      })
    ).toBe('label: COD-8 (COD-100)');
  });

  it('leaves out an empty side', () => {
    expect(
      formatTable({
        ...EMPTY_VIEW,
        table: {
          before: [{ ticket: 'COD-4', kind: 'plan' }],
          after: [],
          label: []
        }
      })
    ).toBe('before: COD-4 plan');
  });

  it('says nothing when empty', () => {
    expect(formatTable(EMPTY_VIEW)).toBe('nothing');
  });
});

describe('implement spend', () => {
  const row = (day: string, cost: unknown) =>
    JSON.stringify({ day, ticket: 'COD-1', cost });

  it('sums only the given day', () => {
    const ledger = [
      row('2026-10-11', 1.5),
      row('2026-10-10', 9),
      row('2026-10-11', 1.7)
    ].join('\n');
    expect(spendForDay(ledger, '2026-10-11')).toBeCloseTo(3.2);
  });

  it('sums a negative correction row', () => {
    const ledger = [row('2026-10-11', 5), row('2026-10-11', -3.5)].join('\n');
    expect(spendForDay(ledger, '2026-10-11')).toBeCloseTo(1.5);
  });

  // COD-681's session reserved before midnight and settled after it
  it('reads a settle that crossed midnight as 0 on its own day', () => {
    const ledger = [row('2026-10-31', 15), row('2026-11-01', -9.1666)].join(
      '\n'
    );
    expect(spendForDay(ledger, '2026-10-31')).toBe(15);
    expect(spendForDay(ledger, '2026-11-01')).toBe(0);
  });

  it('reads a day that sums below zero as 0, not unreadable', () => {
    const ledger = [row('2026-10-11', 2), row('2026-10-11', -5)].join('\n');
    expect(spendForDay(ledger, '2026-10-11')).toBe(0);
  });

  it('is zero for a missing or empty ledger', () => {
    expect(spendForDay(undefined, '2026-10-11')).toBe(0);
    expect(spendForDay('', '2026-10-11')).toBe(0);
    expect(spendForDay('\n\n', '2026-10-11')).toBe(0);
  });

  it.each([
    ['not json'],
    ['[1]'],
    [row('2026-10-11', 'x')],
    [row('2026-10-11', null)],
    ['{"day":"2026-10-11"}']
  ])('is unreadable with the bad line %j', (bad) => {
    const ledger = [row('2026-10-11', 1), bad].join('\n');
    expect(spendForDay(ledger, '2026-10-11')).toBeUndefined();
  });

  it.each([
    [undefined, 40],
    ['', 40],
    ['abc', 40],
    ['-5', 40],
    ['25', 25]
  ])('cap %j is %i', (value, expected) => {
    expect(implementCap(value)).toBe(expected);
  });

  it.each([
    [undefined, '0', 0, 'file'],
    [undefined, '25\n', 25, 'file'],
    ['10', '25', 25, 'file'],
    ['10', 'x', 10, 'env'],
    ['10', '-1', 10, 'env'],
    ['10', '1e2', 10, 'env'],
    ['10', '0x10', 10, 'env'],
    ['10', '', 10, 'env'],
    ['0', '', 40, 'default'],
    ['0', 'x', 40, 'default'],
    [undefined, undefined, 40, 'default']
  ])(
    'cap with env %j and file %j is %i from %s',
    (env, file, expected, source) => {
      expect(implementCap(env, file)).toBe(expected);
      expect(implementCapSource(env, file)).toEqual({
        cap: expected,
        source
      });
    }
  );

  it.each([
    [undefined, 5, 'default'],
    ['', 5, 'default'],
    ['3\n', 3, 'file'],
    ['1', 1, 'file'],
    ['20', 20, 'file'],
    ['0', 5, 'default'],
    ['21', 5, 'default'],
    ['2.5', 5, 'default'],
    ['-3', 5, 'default'],
    ['x', 5, 'default']
  ])('limit file %j is %i from %s', (file, value, source) => {
    expect(queueLimit(file)).toEqual({ value, source });
  });

  it('marks where the cap came from', () => {
    expect(formatImplement(1, 25, undefined, 15, 'file')).toBe(
      'implement spend today $1.00 of $25 (desk), no implementing session yet'
    );
    expect(formatImplement(1, 30, undefined, 15, 'env')).toBe(
      'implement spend today $1.00 of $30 (env), no implementing session yet'
    );
  });

  it.each([
    [undefined, 15],
    ['0', 15],
    ['abc', 15],
    ['20', 20]
  ])('budget %j is %i', (value, expected) => {
    expect(implementBudget(value)).toBe(expected);
  });

  it.each([
    [undefined, 30, 'default'],
    ['', 30, 'default'],
    ['abc', 30, 'default'],
    ['-5', 30, 'default'],
    ['1e2', 30, 'default'],
    ['0', 0, 'file'],
    ['12.5\n', 12.5, 'file']
  ])('chat cap file %j is %i from %s', (file, cap, source) => {
    expect(chatCapSource(file)).toEqual({ cap, source });
  });

  it('sums the chat ledger for the month, reservations and settling rows alike', () => {
    const ledger = [
      '{"month":"2026-12","thread":"a","cost":2,"kind":"reserve"}',
      '{"month":"2026-12","thread":"a","cost":-0.5,"kind":"settle"}',
      '{"month":"2026-11","thread":"a","cost":9,"kind":"reserve"}',
      'not json',
      '{"month":"2026-12","thread":"b","cost":"x"}',
      '{"month":"2026-12","thread":"b","cost":1}'
    ].join('\n');
    expect(chatSpendForMonth(ledger, '2026-12')).toBe(2.5);
    expect(chatSpendForMonth(ledger, '2027-01')).toBe(0);
    expect(chatSpendForMonth(undefined, '2026-12')).toBe(0);
    expect(chatSpendForMonth('{"month":"2026-12","cost":-3}', '2026-12')).toBe(
      0
    );
  });

  it('formats the chat month and marks a cap from the desk or one reached', () => {
    expect(formatChat(2.5, 30)).toBe('chat spend this month $2.50 of $30');
    expect(formatChat(2.5, 20, 'file')).toBe(
      'chat spend this month $2.50 of $20 (desk)'
    );
    expect(formatChat(20, 20, 'file')).toBe(
      'chat spend this month $20.00 of $20 (desk) (over; no turn starts until the cap is raised)'
    );
  });

  it('counts a cap as reached when the spend plus a turn budget passes it', () => {
    // chat.sh refuses a turn at spent + budget > cap; the default budget is 3
    expect(chatCapReached(27, 30)).toBe(false);
    expect(chatCapReached(27.01, 30)).toBe(true);
    expect(chatCapReached(27, 30, 5)).toBe(true);
    expect(formatChat(28, 30)).toContain('(over;');
    expect(formatChat(28, 30, 'default', 1)).not.toContain('(over;');
  });

  it.each([
    [undefined, 3],
    ['', 3],
    ['lots', 3],
    ['-1', 3],
    ['1e2', 3],
    ['0', 0],
    ['5', 5],
    ['2.5', 2.5]
  ])('chat budget %j is %d', (value, budget) => {
    expect(chatBudget(value)).toBe(budget);
  });

  it('reads the last implementing row', () => {
    const runs = [
      '{"when":"a","outcome":"implemented","ticket":"COD-1"}',
      '{"when":"b","outcome":"skip","ticket":""}',
      '{"when":"c","outcome":"cap","ticket":"COD-2"}',
      '{"when":"d","outcome":"planned","ticket":"COD-3"}'
    ].join('\n');
    expect(lastImplementRun(runs)).toEqual({
      when: 'c',
      outcome: 'cap',
      ticket: 'COD-2'
    });
    expect(lastImplementRun('')).toBeUndefined();
  });

  it('formats the line', () => {
    expect(
      formatImplement(3.2, 40, {
        when: '2026-10-11 09:00',
        outcome: 'implemented',
        ticket: 'COD-1'
      })
    ).toBe(
      'implement spend today $3.20 of $40, last implemented COD-1 (2026-10-11 09:00)'
    );
    expect(formatImplement(0, 40, undefined)).toBe(
      'implement spend today $0.00 of $40, no implementing session yet'
    );
  });

  it.each([
    [39.99, ''],
    [40, ' (over; a run may overshoot by its $15 budget)'],
    [44.76, ' (over; a run may overshoot by its $15 budget)']
  ])('marks spend %s against the cap', (spent, over) => {
    expect(formatImplement(spent, 40, undefined, 15)).toBe(
      `implement spend today $${spent.toFixed(2)} of $40${over}, no implementing session yet`
    );
  });

  it('counts limited as an implementing outcome and shows the hold', () => {
    const until = Date.UTC(2026, 10, 15, 7, 10) / 1000;
    expect(
      lastImplementRun('{"when":"a","outcome":"limited","ticket":"COD-9"}')
    ).toEqual({ when: 'a', outcome: 'limited', ticket: 'COD-9' });
    expect(formatImplement(0, 40, undefined, 15, 'default', until)).toBe(
      'held by the session limit until 07:10 UTC, implement spend today $0.00 of $40, no implementing session yet'
    );
  });

  it.each([
    ['{"until":2000,"text":"x","at":"y"}', 1000, 2000],
    ['{"until":2000}', 2000, undefined],
    ['{"until":"2000"}', 1000, undefined],
    ['not json', 1000, undefined],
    [undefined, 1000, undefined]
  ])('limited-until %j at %i is %j', (text, now, expected) => {
    expect(limitedUntil(text, now)).toBe(expected);
  });

  it('warns when the ledger is unreadable', () => {
    expect(formatImplement(undefined, 40, undefined)).toBe(
      'implement spend unreadable: implement-spend.jsonl has a bad line; no launch until it is fixed'
    );
  });

  it('reads the PATH from an installed plist', () => {
    const plist = renderPlist({
      script: '/h/run.sh',
      home: '/h',
      repo: '/r',
      path: '/a&b/bin:/usr/bin',
      memoryDir: '/m',
      suggest: suggestDefaults,
      devlog: { budgetUsd: 5, days: 7 },
      review: { budgetUsd: 5, days: 1 },
      refine: { budgetUsd: 5, days: 7 }
    });
    expect(plistPath(plist)).toBe('/a&b/bin:/usr/bin');
  });

  it.each([
    [undefined],
    [''],
    ['<plist><dict><key>Label</key><string>x</string></dict></plist>'],
    [
      '<key>EnvironmentVariables</key><dict><key>PATH</key><string> </string></dict>'
    ]
  ])('has no plist PATH in %j', (plist) => {
    expect(plistPath(plist)).toBeUndefined();
  });

  it.each([
    ['v22.3.0\n', 22],
    ['v20.1.0', 20],
    ['nope', undefined]
  ])('reads node major from %j', (text, expected) => {
    expect(nodeMajor(text)).toBe(expected);
  });
});

describe('remote logs', () => {
  it('lists the container log folder over ssh, one argv entry per word', () => {
    expect(remoteListLogs('agent-host')).toEqual([
      'agent-host',
      'docker',
      'exec',
      'cdwr-agent',
      'ls',
      '-1',
      '/home/agent/.cdwr/agent-queue/logs'
    ]);
  });

  it('picks the scheduler log, or the newest run log', () => {
    const names = [
      '2026-10-18_0900.log',
      '2026-10-19_0810.log',
      'scheduler.log'
    ];
    expect(remoteLogFile(false, names)).toBe(
      '/home/agent/.cdwr/agent-queue/logs/scheduler.log'
    );
    expect(remoteLogFile(true, names)).toBe(
      '/home/agent/.cdwr/agent-queue/logs/2026-10-19_0810.log'
    );
    expect(remoteLogFile(true, ['scheduler.log'])).toBeUndefined();
  });

  it('tails, or cats for 0 lines', () => {
    const file = '/f.log';
    expect(remoteReadLog('h', file, 25).slice(4)).toEqual([
      'tail',
      '-n',
      '25',
      file
    ]);
    expect(remoteReadLog('h', file, 0).slice(4)).toEqual(['cat', file]);
  });
});

describe('remoteCdwr', () => {
  it('runs cdwr in the container checkout through secrets.sh, one argv entry per word', () => {
    expect(remoteCdwr('agent-host', ['agent', 'notify', 'action'])).toEqual([
      'agent-host',
      'docker',
      'exec',
      '-w',
      '/work/codeware-agent',
      'cdwr-agent',
      '/opt/agent-host/secrets.sh',
      'node',
      'tools/cdwr/bin/cdwr.mjs',
      'agent',
      'notify',
      'action'
    ]);
  });
});

describe('remoteCdwr with ghToken', () => {
  it('runs the wrapper right after secrets.sh', () => {
    expect(
      remoteCdwr('agent-host', ['agent', 'worktree', 'prune'], {
        ghToken: true
      }).slice(6, 10)
    ).toEqual([
      '/opt/agent-host/secrets.sh',
      '/opt/agent-host/with-gh-token.sh',
      'node',
      'tools/cdwr/bin/cdwr.mjs'
    ]);
  });
});

describe('parseLoopPid', () => {
  it.each([
    ['123\n', 123],
    ['1', 1],
    ['', undefined],
    [undefined, undefined],
    ['abc', undefined],
    ['-5', undefined],
    ['0', undefined],
    ['1.5', undefined]
  ])('reads %j as %s', (text, expected) => {
    expect(parseLoopPid(text)).toBe(expected);
  });
});

describe('schedulerHere', () => {
  it.each([
    ['container', false, false, true],
    ['launchd', true, false, true],
    ['launchd', false, true, true],
    ['launchd', false, false, false]
  ] as const)(
    '%s loaded=%s plist=%s -> %s',
    (host, loaded, plist, expected) => {
      expect(schedulerHere(host, { loaded }, plist)).toBe(expected);
    }
  );
});

describe('installWork', () => {
  const fresh = {
    schedulerHere: false,
    schedulerFlag: false,
    scripts: 'missing' as const,
    appCredentials: false,
    linearServerCurrent: false,
    scheduler: {
      worktreeExists: false,
      envCopies: ['tools/cdwr/.env'],
      depsInstalled: false,
      plistCurrent: false,
      jobLoaded: false,
      jobScriptCurrent: false
    }
  };
  const current = {
    ...fresh,
    scripts: 'current' as const,
    appCredentials: true,
    linearServerCurrent: true,
    scheduler: {
      worktreeExists: true,
      envCopies: [],
      depsInstalled: true,
      plistCurrent: true,
      jobLoaded: true,
      jobScriptCurrent: true
    }
  };

  it('sets up only the attended side by default', () => {
    expect(installWork(fresh)).toEqual({
      scheduler: false,
      worktree: false,
      envCopies: [],
      deps: false,
      script: true,
      plist: false,
      reload: false,
      credentials: true,
      mcp: true
    });
  });

  it('adds the scheduler with the flag', () => {
    expect(installWork({ ...fresh, schedulerFlag: true })).toEqual({
      scheduler: true,
      worktree: true,
      envCopies: ['tools/cdwr/.env'],
      deps: true,
      script: true,
      plist: true,
      reload: true,
      credentials: true,
      mcp: true
    });
  });

  it('keeps a job already here current without the flag', () => {
    const work = installWork({
      ...current,
      schedulerHere: true,
      scripts: 'stale',
      scheduler: { ...current.scheduler, plistCurrent: false }
    });
    expect(work).toMatchObject({
      scheduler: true,
      script: true,
      plist: true,
      reload: true
    });
  });

  it('reloads a job that runs another script', () => {
    expect(
      installWork({
        ...current,
        schedulerHere: true,
        scheduler: { ...current.scheduler, jobScriptCurrent: false }
      })
    ).toMatchObject({ plist: false, reload: true });
  });

  it('refreshes stale copies on an attended Mac, nothing else', () => {
    expect(installWork({ ...current, scripts: 'stale' })).toEqual({
      scheduler: false,
      worktree: false,
      envCopies: [],
      deps: false,
      script: true,
      plist: false,
      reload: false,
      credentials: false,
      mcp: false
    });
  });

  it.each([false, true])(
    'has nothing to do when current (scheduler %s)',
    (here) => {
      expect(installWork({ ...current, schedulerHere: here })).toEqual({
        scheduler: here,
        worktree: false,
        envCopies: [],
        deps: false,
        script: false,
        plist: false,
        reload: false,
        credentials: false,
        mcp: false
      });
    }
  );
});

describe('parseWatchSource', () => {
  const now = new Date('2026-11-05T00:12:00Z');

  it('reads the four kinds', () => {
    expect(parseWatchSource('local', now)).toEqual({ kind: 'local' });
    expect(parseWatchSource('local, remote unreadable', now)).toEqual({
      kind: 'fallback'
    });
    expect(parseWatchSource('nuc · 2026-11-05T00:00:00Z', now)).toEqual({
      kind: 'remote',
      host: 'nuc',
      at: '2026-11-05T00:00:00Z',
      ageMs: 12 * 60_000
    });
    expect(parseWatchSource('something else', now)).toEqual({
      kind: 'unknown'
    });
    expect(parseWatchSource('nuc · not a date', now)).toEqual({
      kind: 'unknown'
    });
  });

  it('never gives a negative age', () => {
    expect(parseWatchSource('nuc · 2026-11-06T00:00:00Z', now)).toMatchObject({
      ageMs: 0
    });
  });

  it('keeps the stale limit at two hours', () => {
    expect(STALE_WATCH_MS).toBe(7_200_000);
  });
});

describe('formatWatchSource', () => {
  const remote = (ageMs: number) =>
    formatWatchSource({ kind: 'remote', host: 'nuc', at: '', ageMs });

  it.each([
    [0, 'nuc, just now'],
    [12 * 60_000, 'nuc, 12 min ago'],
    [3 * 3_600_000, 'nuc, 3 h ago'],
    [2 * 86_400_000, 'nuc, 2 d ago']
  ])('formats a remote row %d ms old', (ageMs, text) => {
    expect(remote(ageMs)).toBe(text);
  });

  it('formats the others', () => {
    expect(formatWatchSource({ kind: 'local' })).toBe('local');
    expect(formatWatchSource({ kind: 'fallback' })).toBe(
      "local (the NUC's row is unreadable)"
    );
    expect(formatWatchSource({ kind: 'unknown' })).toBe('unknown');
  });
});
