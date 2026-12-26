import { shortAge } from './age';
import {
  SHARED_KEY,
  type TenantDeploy,
  type TenantDeployApp,
  type TenantHealth,
  type TenantRow,
  utcClock
} from './model';
import {
  BACKUP_STALE_HOURS,
  DB_CONNECTIONS_WARN_SHARE,
  DRIFT_STALE_HOURS,
  MAIL_DAY_WARN_SHARE,
  PROBE_STALE_HOURS,
  SHOWCASE_STALE_HOURS,
  certPending,
  connectionsWarnAt,
  mailFailing,
  senderOnDomain
} from './thresholds';

// What is wrong with a tenant row, as the problem cards of the tenants view say it. Pure:
// each kind is one predicate with its threshold written in the problem, so the card can say
// why it was raised. The row's status derives from the same predicates.

export type ProblemKind =
  | 'backup'
  | 'behind'
  | 'cert'
  | 'connections'
  | 'deploy'
  | 'deploy-behind'
  | 'down'
  | 'drift'
  | 'errors'
  | 'mail'
  | 'new-issue'
  | 'no-app'
  | 'probe-stale'
  | 'showcase';

export type ProblemSeverity = 'down' | 'warn';

export type Problem = {
  /** `<row>:<kind>`, with `:<app or hostname>` for the kinds that come one per app or domain */
  key: string;
  /** The row's key: a tenant's slug, or `_shared` */
  row: string;
  kind: ProblemKind;
  severity: ProblemSeverity;
  title: string;
  evidence: string[];
  /** The rule that raised it, in words */
  threshold: string;
  /** What can be done, one line each; the card has no buttons yet */
  actions: string[];
  /** The Sentry issue a `new-issue` problem is about */
  ref?: { shortId: string; level: string; url: string };
  /** The deploy run a `deploy` or `deploy-behind` problem is about */
  run?: { runId: number; url: string };
};

/** Open (unresolved) error events in the last 24 hours from which an error spike counts; a row from before the open count uses its total */
export const ERRORS_MIN = 10;

/** How many times the daily average of all events over the six days before the 24 hours an error spike must reach */
export const ERRORS_FACTOR = 3;

/** The health check gives up after this many seconds */
const HEALTH_TIMEOUT_S = 10;

/** Where an issue is listed in Sentry */
export const sentryIssueUrl = (org: string, shortId: string): string =>
  `https://${org}.sentry.io/issues/?query=${encodeURIComponent(shortId)}`;

const short = (sha: string): string => sha.slice(0, 7);

/** Why an app reads down: Fly's reason, the nightly request, or on a row from before both the request of that tick */
const downEvidence = (h: TenantHealth): string[] => {
  const answer = (status: number | null) =>
    status === null
      ? `got no answer within ${HEALTH_TIMEOUT_S} s`
      : `answered ${status}`;
  const found: string[] = [];
  if (h.reason) found.push(h.reason);
  if (h.probe && (!h.probe.ok || (h.probe.status ?? 200) !== 200))
    found.push(`The request at ${h.probe.at} ${answer(h.probe.status)}`);
  if (found.length > 0) return found;
  return [
    h.status === null
      ? `No answer within ${HEALTH_TIMEOUT_S} s`
      : `Health check answered ${h.status}`
  ];
};

const down = (row: TenantRow): Problem[] =>
  row.apps.flatMap((a): Problem[] => {
    const base = { row: row.key, kind: 'down', severity: 'down' } as const;
    const key = `${row.key}:down:${a.app}`;
    // First, since an app with no machine also reads not ok
    if (a.machines !== null && a.machines.length === 0)
      return [
        {
          ...base,
          key,
          title: `${a.app} has no machine`,
          evidence: ['The machines were read and the list is empty'],
          threshold:
            'The app has no machine at all. A suspended or stopped machine is not down: apps scale to zero.',
          actions: [
            'Redeploy the app',
            'Check that the app was not destroyed on purpose'
          ]
        }
      ];
    // `ok` is any 2xx, so the status itself decides
    const h = a.health;
    if (h && (!h.ok || (h.status !== null && h.status !== 200)))
      return [
        {
          ...base,
          key,
          title: `${a.app} is down`,
          evidence: downEvidence(h),
          threshold: `A started machine fails its Fly health check, a machine failed, or one is still replacing a tick later; or the nightly request to the app's health check answered anything but 200, or nothing within ${HEALTH_TIMEOUT_S} s. A suspended or stopped machine is not down: apps scale to zero.`,
          actions: [
            "Restart the app's machines (fly machine restart)",
            "Read the app's logs (fly logs)"
          ]
        }
      ];
    return [];
  });

/** One problem per app kind whose deploy switch is on while Fly has no app of that kind for the tenant; an unread Fly list proves nothing, while one app's failed read leaves the row's other apps */
const noApp = (row: TenantRow): Problem[] => {
  if (row.key === SHARED_KEY || (row.errors['fly'] && row.apps.length === 0))
    return [];
  const kinds = new Set(
    row.switches
      .filter(
        (s) =>
          s.flag === 'on' &&
          s.environment === 'production' &&
          !row.apps.some((a) => a.kind === s.app)
      )
      .map((s) => s.app)
  );
  return [...kinds].map((kind) => ({
    key: `${row.key}:no-app:${kind}`,
    row: row.key,
    kind: 'no-app',
    severity: 'warn',
    title: `Deploy switch on for ${kind}, no app on Fly`,
    evidence: [
      `DEPLOY_ENABLED on for ${kind} in production`,
      `Fly has no ${kind} app for the tenant`
    ],
    threshold:
      "A deploy switch is on for an app kind and Fly has no app of that kind for the tenant. A tenant being provisioned shows this until its first deploy; it is not raised when Fly wasn't read.",
    actions: [
      'Run the deploy workflow for the tenant',
      'Turn the deploy switch off if the tenant should not deploy'
    ]
  }));
};

const behind = (row: TenantRow, deploySha: string | null): Problem[] =>
  row.apps
    .filter((a) => a.behind === true)
    .map((a) => {
      const shas = [
        ...new Set((a.machines ?? []).flatMap((m) => (m.sha ? [m.sha] : [])))
      ].map(short);
      const versions = [
        ...new Set(
          (a.machines ?? []).flatMap((m) => (m.version ? [m.version] : []))
        )
      ];
      return {
        key: `${row.key}:behind:${a.app}`,
        row: row.key,
        kind: 'behind',
        severity: 'warn',
        title: `${a.app} is behind`,
        evidence: [
          versions.length && a.latest
            ? `Machines run ${versions.join(', ')}, the newest release is ${a.latest}`
            : `Machines on ${shas.length ? shas.join(', ') : 'no known commit'}${deploySha ? `, the newest deploy of main is ${short(deploySha)}` : ''}`
        ],
        threshold:
          "A machine's commit does not hold the newest release tag of the app's project on main.",
        actions: [
          'Wait for the next deploy run',
          'Open the deploy run and check its job for this app'
        ]
      };
    });

const cert = (row: TenantRow): Problem[] =>
  row.domains
    .filter((d) => certPending(d.certificate))
    .map((d) => ({
      key: `${row.key}:cert:${d.hostname}`,
      row: row.key,
      kind: 'cert',
      severity: 'warn',
      title: `Certificate of ${d.hostname} is not ready`,
      evidence: [`Fly reports the certificate as ${d.certificate}`],
      threshold:
        'A domain whose certificate is anything but ready. An unread certificate (unknown) does not count.',
      actions: [
        'Check the domain’s DNS records (fly certs check)',
        'Wait: a new certificate takes a few minutes'
      ]
    }));

const connections = (row: TenantRow): Problem[] => {
  const db = row.db;
  if (
    row.key !== SHARED_KEY ||
    db === null ||
    db.connections === null ||
    db.limit === null ||
    db.limit <= 0 ||
    db.connections < connectionsWarnAt(db.limit)
  )
    return [];
  const top = Object.entries(db.byApplication)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([name, n]) => `${name} ${n}`);
  return [
    {
      key: `${row.key}:connections`,
      row: row.key,
      kind: 'connections',
      severity: 'warn',
      title: 'Postgres connections near the limit',
      evidence: [
        `${db.connections} of ${db.limit} connections in use`,
        ...(top.length ? [top.join(', ')] : []),
        ...(db.peak
          ? [`peak today ${db.peak.connections} at ${utcClock(db.peak.at)} UTC`]
          : [])
      ],
      threshold: `${connectionsWarnAt(db.limit)} or more of the ${db.limit} usable connections in use: ${DB_CONNECTIONS_WARN_SHARE * 100} percent of max_connections less the reserved slots, counted across the whole server.`,
      actions: [
        'See which application holds the connections',
        'Restart the app that leaks connections (fly machine restart)'
      ]
    }
  ];
};

const errors = (row: TenantRow): Problem[] => {
  const s = row.sentry;
  if (!s) return [];
  // A row from before the open count falls back on the total
  const open = s.open24h ?? s.count24h;
  const average = Math.max(0, (s.count7d - s.count24h) / 6);
  if (open < ERRORS_MIN || open < ERRORS_FACTOR * average) return [];
  const rounded = Math.round(average * 10) / 10;
  return [
    {
      key: `${row.key}:errors`,
      row: row.key,
      kind: 'errors',
      severity: 'warn',
      title: `Error spike: ${open}${s.open24h === null ? '' : ' open'} in 24 hours`,
      evidence: [
        `24 h: ${s.count24h} events${s.open24h === null ? ' (open count not read yet)' : `, ${open} open`}, against a daily average of ${rounded} over the six days before`,
        ...(s.top
          ? [
              `${s.top.shortId} · ${s.top.level} · ${s.top.count}× · ${s.top.title}`
            ]
          : [])
      ],
      threshold: `At least ${ERRORS_MIN} open (unresolved) events in 24 hours and at least ${ERRORS_FACTOR} times the daily average of all events, open or resolved, over the six days before; with no average, ${ERRORS_MIN} is enough. A regression reopens its issue, so its events count as open again.`,
      actions: ['Open the issue in Sentry', 'Check what deployed in that time']
    }
  ];
};

/** One problem per unresolved issue first seen on production in the last 24 hours */
const newIssue = (row: TenantRow): Problem[] => {
  const org = row.sentry?.org;
  if (!org) return [];
  return (row.sentry?.fresh ?? []).map((issue) => ({
    key: `${row.key}:new-issue:${issue.shortId}`,
    ref: {
      shortId: issue.shortId,
      level: issue.level,
      url: sentryIssueUrl(org, issue.shortId)
    },
    row: row.key,
    kind: 'new-issue',
    severity: 'warn',
    title: `New Sentry issue ${issue.shortId}`,
    evidence: [
      `${issue.shortId} · ${issue.level} · ${issue.title}${issue.firstSeen ? ` · first seen ${issue.firstSeen}` : ''}`
    ],
    threshold:
      'An unresolved Sentry issue first seen on production in the last 24 hours, level error or fatal. It leaves the list after a day, so it is raised once.',
    actions: ['Open the issue in Sentry', 'Check what deployed in that time']
  }));
};

const runLine = (run: TenantDeploy): string =>
  `Run ${run.runId} on ${short(run.sha)}${run.at ? `, ${run.at}` : ''}`;

/** The failed apps of a failed run that belong on `key`; one the collector could not place goes to `_shared` */
const failedAppsOn = (run: TenantDeploy, key: string): TenantDeployApp[] =>
  run.apps.filter(
    (a) => a.outcome === 'failed' && (a.row ?? SHARED_KEY) === key
  );

/**
 * The newest deploy run of main, from the shared row, attributed per row: a failed tenant app
 * on that tenant's row, the host app, an unplaced app and a failure no app row explains (a
 * shared job, or a run from before the per-app results) on `_shared`. An app that still serves
 * its old release is `deploy-behind`; otherwise `deploy`, which means not serving.
 */
const deploy = (row: TenantRow, run: TenantDeploy | null): Problem[] => {
  if (run?.conclusion !== 'failure') return [];
  const own = failedAppsOn(run, row.key);
  // On `_shared` also when no app failed: the run failed in a job of its own
  const sharedJob =
    row.key === SHARED_KEY && !run.apps.some((a) => a.outcome === 'failed');
  if (own.length === 0 && !sharedJob) return [];
  const behind =
    own.length > 0 && !sharedJob && own.every((a) => a.stillServing === true);
  const transient =
    own.length > 0 && own.every((a) => a.failureClass === 'transient');
  const names = own.map((a) => a.app ?? a.name).join(', ');
  const errorLines = own.flatMap((a) =>
    a.failureClass !== 'transient' && a.errorLine
      ? [`${a.app ?? a.name}: ${a.errorLine}`]
      : []
  );
  const evidence = [
    runLine(run),
    ...(own.length > 0
      ? [
          `Failed: ${names}${transient ? ', a transient failure' : ''}`,
          ...(behind ? ['Still serving the previous release'] : [])
        ]
      : []),
    ...errorLines
  ];
  const actions = transient
    ? ['Rerun failed jobs', 'Open the run']
    : ['Open the run', 'Fix the failing job and rerun it'];
  const ref = { run: { runId: run.runId, url: run.url } };
  if (behind)
    return [
      {
        key: `${row.key}:deploy-behind`,
        row: row.key,
        kind: 'deploy-behind',
        severity: 'warn',
        title: `The newest deploy of main failed for ${names}, which still serves its previous release`,
        evidence,
        threshold:
          'An app failed in the newest deploy run of main and its machines still serve the previous release. It clears when a newer run deploys it; it does not block production.',
        actions,
        ...ref
      }
    ];
  return [
    {
      key: `${row.key}:deploy`,
      row: row.key,
      kind: 'deploy',
      severity: 'warn',
      title:
        own.length > 0
          ? `The newest deploy of main failed for ${names}`
          : "The newest deploy of main's deploy job failed",
      evidence,
      threshold:
        own.length > 0
          ? 'An app failed in the newest deploy run of main and was not seen serving its previous release (not serving, or not checked). It clears when a newer run deploys it.'
          : "The deploy job of the newest deploy run of main concluded failure. It clears when a newer run's deploy job does not fail; a skipped job is not a failure.",
      actions,
      ...ref
    }
  ];
};

// A failed last run with a fresh newest dump is not a problem: the sheet shows it, nothing more
const backup = (row: TenantRow, now: number): Problem[] => {
  const b = row.backup;
  if (row.key !== SHARED_KEY || b === null) return [];
  const at = b.newestAt === null ? NaN : Date.parse(b.newestAt);
  const ageH = (now - at) / 36e5;
  // A time that does not parse counts as no dump
  if (Number.isFinite(ageH) && ageH <= BACKUP_STALE_HOURS) return [];
  return [
    {
      key: `${row.key}:backup`,
      row: row.key,
      kind: 'backup',
      severity: 'warn',
      title: Number.isFinite(ageH)
        ? `The newest database backup is ${shortAge(ageH * 60)} old`
        : 'No database backup on the NUC yet',
      evidence: [
        ...(b.newest
          ? [`Newest dump ${b.newest}${b.newestAt ? `, ${b.newestAt}` : ''}`]
          : []),
        ...(b.lastRun && !b.lastRun.ok
          ? [
              `Last run ${b.lastRun.at} failed: ${b.lastRun.error ?? 'no error recorded'}`
            ]
          : [])
      ],
      threshold: `The newest dump is more than ${BACKUP_STALE_HOURS} hours old; the NUC dumps the cms database each night after 02:00. A backup that was never configured is not a problem.`,
      actions: [
        'Read the scheduler log on the NUC (backup-status.json in the queue home)',
        'Run `cdwr agent backup` on the NUC by hand'
      ]
    }
  ];
};

/**
 * One problem per finding of the last daily sweep, and one more when that sweep is stale, so old
 * findings never pass for current ones; the rules it could not check raise none
 */
const drift = (row: TenantRow, now: number): Problem[] => {
  const d = row.drift;
  if (row.key !== SHARED_KEY || d === null) return [];
  const ageH = (now - Date.parse(d.at)) / 36e5;
  // A time that does not parse counts as stale
  const stale: Problem[] =
    Number.isFinite(ageH) && ageH <= DRIFT_STALE_HOURS
      ? []
      : [
          {
            key: `${row.key}:drift:stale`,
            row: row.key,
            kind: 'drift',
            severity: 'warn',
            title: Number.isFinite(ageH)
              ? `The last platform sweep is ${shortAge(ageH * 60)} old`
              : 'The last platform sweep has no time',
            evidence: [`Swept ${d.at}, ${d.findings.length} finding(s)`],
            threshold: `The newest sweep is more than ${DRIFT_STALE_HOURS} hours old; the NUC sweeps once a day after 03:00, so its findings may no longer hold.`,
            actions: [
              'Read the scheduler log on the NUC (sweep-failed in the queue home)',
              'Run `cdwr agent sweep` on the NUC by hand'
            ]
          }
        ];
  return [
    ...stale,
    ...d.findings.map((f) => ({
      key: `${row.key}:drift:${f.key}`,
      row: row.key,
      kind: 'drift' as const,
      severity: 'warn' as const,
      title: f.message,
      evidence: [
        `Rule ${f.rule || 'unknown'}${f.subject ? ` on ${f.subject}` : ''}, swept ${d.at}`
      ],
      threshold:
        'The daily sweep (`cdwr agent sweep`) checks outcomes against what should hold, and this one does not. It clears once a sweep no longer finds it.',
      // A fix is a command or, for the spend ledger, a sentence: shown as written
      actions: [f.fix || 'Read sweep.json in the queue home']
    }))
  ];
};

/** A showcase whose nightly reset failed, or whose last reset is stale; one never reset yet is not, since its first reset is part of going live */
const showcase = (row: TenantRow, now: number): Problem[] => {
  const s = row.showcase;
  if (s === null) return [];
  const base: Omit<Problem, 'title' | 'evidence'> = {
    key: `${row.key}:showcase`,
    row: row.key,
    kind: 'showcase',
    severity: 'warn',
    threshold: `The nightly reset runs at 03:30 Stockholm time; a showcase is flagged when it failed, or when its last reset is more than ${SHOWCASE_STALE_HOURS} hours old. A showcase never reset yet is not a problem.`,
    actions: [
      'Read the cms logs around 03:30 for [resetShowcases]',
      `Run \`cdwr tenant reset-showcase --env production --tenant ${row.key}\` by hand`
    ]
  };
  if (s.outcome?.startsWith('failed'))
    return [
      {
        ...base,
        title: 'Showcase reset failed',
        evidence: [
          s.resetAt
            ? `Last tried ${s.resetAt}; the reason is on the tenant (showcaseResetOutcome) and in the cms logs`
            : 'The reason is on the tenant (showcaseResetOutcome) and in the cms logs'
        ]
      }
    ];
  if (s.resetAt === null) return [];
  const ageH = (now - Date.parse(s.resetAt)) / 36e5;
  // A time that does not parse is not an age
  if (!Number.isFinite(ageH) || ageH <= SHOWCASE_STALE_HOURS) return [];
  return [
    {
      ...base,
      title: `Showcase not reset for ${shortAge(ageH * 60)}`,
      evidence: [`Last reset ${s.resetAt}`]
    }
  ];
};

/** One problem per app whose last nightly request is stale; an app never asked yet is not a problem */
const probeStale = (row: TenantRow, now: number): Problem[] =>
  row.apps.flatMap((a): Problem[] => {
    const at = a.health?.probe?.at;
    if (!at) return [];
    const ageH = (now - Date.parse(at)) / 36e5;
    // A time that does not parse is not an age
    if (!Number.isFinite(ageH) || ageH <= PROBE_STALE_HOURS) return [];
    return [
      {
        key: `${row.key}:probe-stale:${a.app}`,
        row: row.key,
        kind: 'probe-stale',
        severity: 'warn',
        title: `${a.app} not asked for ${shortAge(ageH * 60)}`,
        evidence: [`Last request ${at}`],
        threshold: `Once a night, from 03:40 Stockholm time, the NUC sends a request to each app's health check, proof that a suspended app still boots; it is flagged when the last one is more than ${PROBE_STALE_HOURS} hours old. An app never asked yet is not a problem.`,
        actions: [
          'Check that the platform step runs (cdwr agent status)',
          'Read platform-health.json in the queue home'
        ]
      }
    ];
  });

/** An app's mail that is switched off, a sender off the tenant's domains, sends failing, and the shared row near Brevo's daily limit */
const mail = (row: TenantRow): Problem[] => {
  // A row built before the column existed has none
  const m = row.mail;
  if (!m) return [];
  const base = { row: row.key, kind: 'mail', severity: 'warn' } as const;
  const found: Problem[] = [];
  const app = m.app;
  if (app && !app.enabled)
    found.push({
      ...base,
      key: `${row.key}:mail:disabled`,
      title: `Email is disabled on ${app.name}`,
      evidence: [`${app.name} reports its email as disabled`],
      threshold: 'An app that has recorded its mail as disabled.',
      actions: [
        'Check the app’s mail settings (SMTP relay host and credentials)',
        'Run `cdwr tenant mail` for the steps'
      ]
    });
  const sender = m.sender;
  if (sender?.kind === 'own' && sender.address) {
    const domain = sender.address.split('@').pop() ?? '';
    const hostnames = row.domains.map((d) => d.hostname);
    if (!senderOnDomain(domain, hostnames))
      found.push({
        ...base,
        key: `${row.key}:mail:sender`,
        title: `Sender ${sender.address} is off the tenant's domains`,
        evidence: [
          `Sender domain ${domain.toLowerCase()}, the tenant's domains: ${hostnames.join(', ') || 'none'}`
        ],
        threshold:
          "A tenant's own sender whose domain is neither one of the tenant's domains nor a parent of one. A tenant on the default sender is not checked.",
        actions: [
          'Set a sender on one of the tenant’s domains',
          'Run `cdwr tenant mail` for the steps'
        ]
      });
  }
  if (app && mailFailing(app))
    found.push({
      ...base,
      key: `${row.key}:mail:failing`,
      title: `Email sends fail on ${app.name}`,
      evidence: [
        `Last failure ${app.lastFailureAt}${app.lastFailureCode ? ` (${app.lastFailureCode})` : ''}, ${app.lastSuccessAt ? `last success ${app.lastSuccessAt}` : 'no success recorded'}`
      ],
      threshold:
        'The newest failed send is newer than the newest successful one, or there was no success.',
      actions: [
        'Read the app’s logs for the failure code',
        'Check the Brevo account and the SMTP credentials'
      ]
    });
  if (
    row.key === SHARED_KEY &&
    m.dayTotal !== null &&
    m.dayLimit !== null &&
    m.dayLimit > 0 &&
    m.dayTotal >= m.dayLimit * MAIL_DAY_WARN_SHARE
  )
    found.push({
      ...base,
      key: `${row.key}:mail:limit`,
      title: 'Email sends near Brevo’s daily limit',
      evidence: [
        `${m.dayTotal} of ${m.dayLimit} sent today${m.day ? ` (${m.day} UTC)` : ''}`
      ],
      threshold: `${MAIL_DAY_WARN_SHARE * 100} percent or more of the daily limit, counted over all cms apps that share the Brevo account.`,
      actions: [
        'Find the app that sends the most today',
        'Upgrade the Brevo plan if the volume is expected'
      ]
    });
  return found;
};

const KIND_ORDER: Record<ProblemKind, number> = {
  backup: 0,
  behind: 1,
  cert: 2,
  connections: 3,
  deploy: 4,
  'deploy-behind': 5,
  down: 6,
  drift: 7,
  errors: 8,
  mail: 9,
  'new-issue': 10,
  'no-app': 11,
  'probe-stale': 12,
  showcase: 13
};
/**
 * The problems of one row; `deploySha` is the commit the newest deploy run of main carries, for
 * the behind evidence; `now` is ms; `run` is that run from the shared row, which a tenant row's
 * deploy problem comes from (the shared row's own by default)
 */
export const problemsOf = (
  row: TenantRow,
  deploySha: string | null = null,
  now: number = Date.now(),
  run: TenantDeploy | null = row.key === SHARED_KEY ? row.deploy : null
): Problem[] => [
  ...down(row),
  ...noApp(row),
  ...behind(row, deploySha),
  ...cert(row),
  ...connections(row),
  ...errors(row),
  ...newIssue(row),
  ...deploy(row, run),
  ...backup(row, now),
  ...drift(row, now),
  ...showcase(row, now),
  ...probeStale(row, now),
  ...mail(row)
];

/** Worst first (down before warn), then by row with `_shared` first, then by kind and key */
export const allProblems = (
  entries: readonly { row: TenantRow }[],
  now: number = Date.now()
): Problem[] => {
  const run = entries.find((e) => e.row.key === SHARED_KEY)?.row.deploy ?? null;
  const deploySha = run?.sha ?? null;
  return entries
    .flatMap((e) => problemsOf(e.row, deploySha, now, run))
    .sort(
      (a, b) =>
        Number(b.severity === 'down') - Number(a.severity === 'down') ||
        Number(b.row === SHARED_KEY) - Number(a.row === SHARED_KEY) ||
        a.row.localeCompare(b.row) ||
        KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
        a.key.localeCompare(b.key)
    );
};
