import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import { cn } from '@codeware/shared/util/ui';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { PaneList, PaneRow } from '../../desk/src/desk/components/detail-pane';
import { HomePage } from '../../desk/src/desk/components/home-page';
import { StatusBadge } from '../../desk/src/desk/components/status-badge';
import { WaitingPage } from '../../desk/src/desk/components/waiting-page';
import { NONE, dayTime, elapsed } from '../../desk/src/desk/format';
import {
  type PhoneHome,
  type PhoneItem,
  phoneWaiting
} from '../../desk/src/desk/view/phone';
import type { StatusTone } from '../../desk/src/desk/view/queue';

import '../../desk/src/fonts.css';
import './harness.css';

// Mockups of the deploy run detail and the "behind" waiting state (COD-1268). Not part of any
// spec's assertions: `deploy-mockups.spec.ts` shoots each `?screen=` for the board.

const RUN_ID = 51864122801;
const RUN_URL = `https://github.com/codeware-sthlm/cdwr/actions/runs/${RUN_ID}`;
const NOW = Date.parse('2026-12-26T10:20:00Z');

type AppResult = {
  app: string;
  outcome: 'failed' | 'deployed';
  /** Failure class; empty for a deployed app */
  cls: string;
  /** The release the app still serves */
  serving: string;
  error: string;
};

const NEW_RELEASE = '402';

// Failed rows first
const APPS: AppResult[] = [
  {
    app: 'cdwr-cms-ks-vininfo',
    outcome: 'failed',
    cls: 'transient',
    serving: '401',
    error: 'stream error: stream ID 3; INTERNAL_ERROR; received from peer'
  },
  ...[
    'cdwr-cms',
    'cdwr-cms-cdwr-io',
    'cdwr-headless-showcase-blog',
    'cdwr-headless-showcase-salon',
    'cdwr-headless-showcase-samfalligheten',
    'cdwr-headless-showcase-tours'
  ].map((app): AppResult => ({
    app,
    outcome: 'deployed',
    cls: '',
    serving: NEW_RELEASE,
    error: ''
  }))
];

type Run = {
  id: number;
  sha: string;
  label: string;
  tone: StatusTone;
  startedAt: number;
  ms: number;
  event: string;
};

const RUNS: Run[] = [
  {
    id: RUN_ID,
    sha: '88bcf19',
    label: 'failure',
    tone: 'bad',
    startedAt: Date.parse('2026-12-26T09:41:00Z'),
    ms: 372_000,
    event: 'push · main'
  },
  {
    id: 51851200417,
    sha: '4178bda',
    label: 'success',
    tone: 'ok',
    startedAt: Date.parse('2026-12-25T16:12:00Z'),
    ms: 341_000,
    event: 'push · main'
  },
  {
    id: 51840977120,
    sha: 'ba5513b',
    label: 'success',
    tone: 'ok',
    startedAt: Date.parse('2026-12-24T21:03:00Z'),
    ms: 358_000,
    event: 'push · main'
  },
  {
    id: 51829310066,
    sha: '0c41206',
    label: 'success',
    tone: 'ok',
    startedAt: Date.parse('2026-12-23T14:30:00Z'),
    ms: 366_000,
    event: 'push · main'
  },
  {
    id: 51811554390,
    sha: 'fe68630',
    label: 'success',
    tone: 'ok',
    startedAt: Date.parse('2026-12-22T08:55:00Z'),
    ms: 349_000,
    event: 'push · main'
  }
];

const THIS_RUN = RUNS[0];
const COMMIT_TITLE =
  'fix(desk): clear a stale home item and treat iPadOS as iOS for push';

const CLASS_TONE: Record<string, StatusTone> = {
  transient: 'warn',
  broken: 'bad'
};

const Outcome = ({ a }: { a: AppResult }) => (
  <StatusBadge tone={a.outcome === 'failed' ? 'bad' : 'ok'}>
    {a.outcome}
  </StatusBadge>
);

const Class = ({ a }: { a: AppResult }) =>
  a.cls ? (
    <StatusBadge tone={CLASS_TONE[a.cls] ?? 'muted'}>{a.cls}</StatusBadge>
  ) : (
    <span className="text-muted-foreground">{NONE}</span>
  );

const Serving = ({ a }: { a: AppResult }) => (
  <span
    className={cn(
      'font-mono text-xs',
      a.serving === NEW_RELEASE ? 'text-muted-foreground' : 'text-warn-text'
    )}
  >
    release {a.serving}
    {a.serving === NEW_RELEASE ? ' (new)' : ' (old)'}
  </span>
);

const Page = ({
  title,
  className,
  children
}: {
  title: string;
  className?: string;
  children: ReactNode;
}) => (
  <main className={cn('flex min-w-0 flex-col gap-4 p-4', className)}>
    <h1 className="text-lg font-semibold">{title}</h1>
    {children}
  </main>
);

const OpenRun = () => (
  <Button size="sm" variant="outline" asChild>
    <a href={RUN_URL} target="_blank" rel="noopener noreferrer">
      Open run
      <ExternalLink data-icon="inline-end" />
    </a>
  </Button>
);

const Facts = () => (
  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
    <dt className="text-muted-foreground">Commit</dt>
    <dd className="min-w-0 wrap-anywhere">
      <span className="font-mono">{THIS_RUN.sha}</span> {COMMIT_TITLE}
    </dd>
    <dt className="text-muted-foreground">Result</dt>
    <dd>
      <StatusBadge tone="bad">failure</StatusBadge>
    </dd>
    <dt className="text-muted-foreground">Started</dt>
    <dd>{dayTime(THIS_RUN.startedAt, NOW)}</dd>
    <dt className="text-muted-foreground">Took</dt>
    <dd className="font-mono">{elapsed(THIS_RUN.ms)}</dd>
  </dl>
);

const RerunLink = () => (
  <a
    href={RUN_URL}
    target="_blank"
    rel="noopener noreferrer"
    className="inline-flex items-center gap-1 text-xs underline underline-offset-2"
  >
    Rerun failed jobs on GitHub
    <ExternalLink className="size-3" aria-hidden="true" />
  </a>
);

const DeploysTable = () => (
  <Table label="Deploy runs">
    <TableHeader>
      <TableRow>
        <TableHead>Run</TableHead>
        <TableHead>Commit</TableHead>
        <TableHead>Result</TableHead>
        <TableHead>Started</TableHead>
        <TableHead>Took</TableHead>
        <TableHead>Event</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {RUNS.map((r) => (
        <TableRow
          key={r.id}
          data-run={r.id}
          className={r.id === RUN_ID ? 'bg-accent' : undefined}
          aria-selected={r.id === RUN_ID}
        >
          <TableCell className="font-mono text-xs">#{r.id}</TableCell>
          <TableCell className="font-mono text-xs">{r.sha}</TableCell>
          <TableCell>
            <StatusBadge tone={r.tone}>{r.label}</StatusBadge>
          </TableCell>
          <TableCell className="text-xs text-muted-foreground">
            {dayTime(r.startedAt, NOW)}
          </TableCell>
          <TableCell className="font-mono text-xs text-muted-foreground">
            {elapsed(r.ms)}
          </TableCell>
          <TableCell className="text-xs text-muted-foreground">
            {r.event}
          </TableCell>
        </TableRow>
      ))}
    </TableBody>
  </Table>
);

/** The pane's own frame: DetailPane without its close buttons, which a still board does not need */
const RunPane = ({ run, apps }: { run: Run; apps: readonly AppResult[] }) => (
  <aside
    aria-label={`Deploy run ${run.id}`}
    className="flex w-full min-w-0 flex-col gap-4 xl:w-96 xl:flex-none"
  >
    <div className="flex flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="font-mono text-xs">#{run.id}</span>
        <StatusBadge tone={run.tone}>{run.label}</StatusBadge>
      </div>
      <h2 className="text-base leading-snug font-semibold">
        Deploy run #{run.id}
      </h2>
      <div className="flex flex-wrap items-center gap-2">
        <OpenRun />
      </div>
    </div>
    <Card className="gap-2 px-4 py-3">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Commit</dt>
        <dd className="min-w-0 wrap-anywhere">
          <span className="font-mono">{run.sha}</span>{' '}
          {run.id === RUN_ID ? COMMIT_TITLE : ''}
        </dd>
        <dt className="text-muted-foreground">Started</dt>
        <dd>{dayTime(run.startedAt, NOW)}</dd>
        <dt className="text-muted-foreground">Took</dt>
        <dd className="font-mono">{elapsed(run.ms)}</dd>
      </dl>
    </Card>
    <Card className="gap-2 px-0 py-3">
      <h3 className="px-4 text-sm font-semibold">Per-app results</h3>
      {apps.length === 0 ? (
        <p className="px-4 text-sm text-muted-foreground">
          No per-app results for this run
        </p>
      ) : (
        <Table label="Per-app results">
          <TableHeader>
            <TableRow>
              <TableHead>App · still serving</TableHead>
              <TableHead>Outcome</TableHead>
              <TableHead>Class</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {apps.map((a) => (
              <AppRows key={a.app} a={a} />
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  </aside>
);

/** One app: its row, and under a failed one the error line (the Error line column) and the rerun link */
const AppRows = ({ a }: { a: AppResult }) => (
  <>
    <TableRow className={a.error ? 'border-b-0' : undefined}>
      <TableCell className="font-mono text-xs wrap-anywhere whitespace-normal">
        <div>{a.app}</div>
        <Serving a={a} />
      </TableCell>
      <TableCell>
        <Outcome a={a} />
      </TableCell>
      <TableCell>
        <Class a={a} />
      </TableCell>
    </TableRow>
    {a.error ? (
      <TableRow>
        <TableCell colSpan={3} className="pt-0 whitespace-normal">
          <div className="text-xs text-muted-foreground">Error line</div>
          <code className="block rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-xs wrap-anywhere">
            {a.error}
          </code>
          <div className="mt-2">
            <RerunLink />
          </div>
        </TableCell>
      </TableRow>
    ) : null}
  </>
);

const DeskRun = ({ empty }: { empty: boolean }) => {
  const run = empty ? RUNS[2] : RUNS[0];
  return (
    <Page title="Sites · Deploys">
      <PaneRow>
        <PaneList>
          <DeploysTable />
        </PaneList>
        <RunPane run={run} apps={empty ? [] : APPS} />
      </PaneRow>
    </Page>
  );
};

const DeskRunPhone = () => (
  <Page title="Sites · Deploys">
    <div>
      <Button variant="ghost" size="sm">
        <ArrowLeft data-icon="inline-start" />
        Back to Deploys
      </Button>
    </div>
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs">#{RUN_ID}</span>
        <StatusBadge tone="bad">failure</StatusBadge>
      </div>
      <h2 className="text-base leading-snug font-semibold">
        Deploy run #{RUN_ID}
      </h2>
      <div>
        <OpenRun />
      </div>
    </div>
    <Card className="gap-2 px-4 py-3">
      <Facts />
    </Card>
    <section className="grid gap-2" aria-label="Per-app results">
      <h3 className="text-sm font-semibold">Per-app results</h3>
      {APPS.map((a) => (
        <Card key={a.app} className="min-w-0 gap-2 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 font-mono text-xs font-semibold wrap-anywhere">
              {a.app}
            </span>
            <Outcome a={a} />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="flex items-center gap-1.5">
              <span className="text-muted-foreground">Class</span>
              <Class a={a} />
            </span>
            <span className="flex items-center gap-1.5">
              <span className="text-muted-foreground">Still serving</span>
              <Serving a={a} />
            </span>
          </div>
          {a.error ? (
            <>
              <code className="block rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-xs wrap-anywhere">
                {a.error}
              </code>
              <RerunLink />
            </>
          ) : null}
        </Card>
      ))}
    </section>
  </Page>
);

// The phone fixtures

const AGE = 22;

const behindItem: PhoneItem = {
  key: 'deploy:cdwr-cms-ks-vininfo',
  id: 'cdwr-cms-ks-vininfo',
  title: 'Production deploy of 88bcf19',
  url: '',
  pr: null,
  group: 'other',
  state: 'Behind · rerun',
  tone: 'warn',
  kind: 'Deploy',
  why: 'Deploy failed (transient), still serving release 401',
  age: AGE,
  action: { kind: 'open', label: 'Rerun on GitHub', href: RUN_URL },
  fix: null,
  command: null,
  selfResolving: false
};

const downItem: PhoneItem = {
  key: 'deploy:cdwr-headless-showcase-tours',
  id: 'cdwr-headless-showcase-tours',
  title: 'Production deploy of 88bcf19',
  url: '',
  pr: null,
  group: 'production',
  state: 'Deploy failed',
  tone: 'bad',
  kind: 'Deploy',
  why: 'Deploy failed (broken), not serving: the app is down',
  age: AGE,
  action: { kind: 'open', label: 'Open run', href: RUN_URL },
  fix: null,
  command: null,
  selfResolving: false
};

const reviewItem: PhoneItem = {
  key: 'COD-1301:review',
  id: 'COD-1301',
  title: 'Retry a failed deploy from the desk',
  url: 'https://linear.app/cdwr/issue/COD-1301',
  pr: 1412,
  group: 'other',
  state: 'Approve now',
  tone: 'ok',
  kind: 'Any approver',
  why: 'Checks are green: an approval merges it',
  age: 95,
  action: {
    kind: 'approve',
    label: 'Approve in GitHub',
    href: 'https://github.com/codeware-sthlm/cdwr/pull/1412'
  },
  fix: null,
  command: null,
  selfResolving: false
};

const handOffItem: PhoneItem = {
  key: 'COD-1302:hand-offs',
  id: 'COD-1302',
  title: 'Rotate the VAPID keys',
  url: 'https://linear.app/cdwr/issue/COD-1302',
  pr: null,
  group: 'other',
  state: 'Hand-off',
  tone: 'warn',
  kind: 'Hand-off',
  why: '2 steps for you, no desk command covers them',
  age: 310,
  action: { kind: 'mac' },
  fix: null,
  command: null,
  selfResolving: false
};

const waitingPage = (items: PhoneItem[]) => (
  <Page title="Waiting on me">
    <WaitingPage
      waiting={phoneWaiting(items)}
      loaded
      onPage={() => undefined}
    />
  </Page>
);

const homeFixture: PhoneHome = {
  tiles: [
    { id: 'waiting', label: 'Waiting', count: 3, tone: 'warn' },
    { id: 'not-ready', label: 'Not ready', count: 7, tone: 'plain' },
    { id: 'failing', label: 'App failing', count: 0, tone: 'plain' },
    { id: 'progress', label: 'In progress', count: 1, tone: 'plain' }
  ],
  rows: [handOffItem, behindItem, reviewItem].sort(
    (a, b) => (b.age ?? 0) - (a.age ?? 0)
  ),
  more: 0,
  agent: [],
  progress: [
    {
      ticket: 'COD-1303',
      title: 'Per-app deploy results',
      done: 1,
      steps: 4,
      next: 'Read the per-app rows from the run',
      ci: 'running'
    }
  ],
  platform: {
    tone: 'warn',
    text: '6 of 7 apps on the new release',
    detail: `Run #${RUN_ID} failed · cdwr-cms-ks-vininfo behind`
  }
};

const SCREENS: Record<string, () => ReactNode> = {
  'desk-run': () => <DeskRun empty={false} />,
  'desk-run-empty': () => <DeskRun empty />,
  'desk-run-phone': () => <DeskRunPhone />,
  'phone-behind': () => waitingPage([behindItem, reviewItem, handOffItem]),
  'phone-blocks': () => waitingPage([downItem, reviewItem, handOffItem]),
  'phone-home': () => (
    <Page title="Home">
      <HomePage home={homeFixture} loaded onPage={() => undefined} />
    </Page>
  )
};

const screen = new URLSearchParams(location.search).get('screen') ?? '';
const render = SCREENS[screen];
const root = document.getElementById('root');
if (!root) throw new Error('#root is missing from the page');
createRoot(root).render(
  <StrictMode>
    {render ? (
      render()
    ) : (
      <Page title={`Unknown screen: ${screen || '(none)'}`}>
        <p>{Object.keys(SCREENS).join(', ')}</p>
      </Page>
    )}
  </StrictMode>
);
