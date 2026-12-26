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
import { ArrowLeft, ExternalLink, X } from 'lucide-react';
import { Fragment } from 'react';

import { PANE_TITLE } from '../constants';
import { NONE, dayTime, elapsed } from '../format';
import type { StatusTone } from '../view/queue';
import type { DeployAppRow, DeployRow } from '../view/sites';

import { StatusBadge } from './status-badge';

type Props = {
  run: DeployRow;
  /** The run's per-app results; null while the table is missing */
  apps: readonly DeployAppRow[] | null;
  now: Date;
  /** Clears the pane: the close button on a wide screen, the back button on a narrow one */
  onClose: () => void;
};

const runUrl = (runId: number): string =>
  `https://github.com/codeware-sthlm/cdwr/actions/runs/${runId}`;

const CLASS_TONE: Record<string, StatusTone> = {
  transient: 'warn',
  'needs-fix': 'bad',
  broken: 'bad'
};

const Outcome = ({ a }: { a: DeployAppRow }) => (
  <StatusBadge
    tone={a.failed ? 'bad' : a.outcome === 'deployed' ? 'ok' : 'muted'}
  >
    {a.outcome}
  </StatusBadge>
);

const Class = ({ a }: { a: DeployAppRow }) =>
  a.failureClass ? (
    <StatusBadge tone={CLASS_TONE[a.failureClass] ?? 'muted'}>
      {a.failureClass}
    </StatusBadge>
  ) : (
    <span className="text-muted-foreground">{NONE}</span>
  );

/** What a failed app serves meanwhile; a deployed app, or one not read, says nothing */
const Serving = ({ a }: { a: DeployAppRow }) =>
  a.failed && a.stillServing !== null ? (
    <span
      className={cn(
        'text-xs',
        a.stillServing ? 'text-warn-text' : 'text-bad-text'
      )}
      data-serving={a.stillServing ? 'still' : 'not'}
    >
      {a.stillServing ? 'still serving' : 'not serving'}
    </span>
  ) : null;

const RerunLink = ({ runId }: { runId: number }) => (
  <a
    href={runUrl(runId)}
    target="_blank"
    rel="noopener noreferrer"
    className="inline-flex items-center gap-1 text-xs underline underline-offset-2"
  >
    Rerun failed jobs on GitHub
    <ExternalLink className="size-3" aria-hidden="true" />
  </a>
);

const ErrorLine = ({ line }: { line: string }) => (
  <code className="block rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-xs wrap-anywhere">
    {line}
  </code>
);

/** One app: its row, and under a failed one the error line and the rerun link */
const AppRows = ({ a, runId }: { a: DeployAppRow; runId: number }) => (
  <Fragment>
    <TableRow
      className={a.failed ? 'border-b-0' : undefined}
      data-app-result={a.name}
    >
      <TableCell className="font-mono text-xs wrap-anywhere whitespace-normal">
        <div>{a.name}</div>
        {a.tenant ? (
          <div className="text-muted-foreground">{a.tenant}</div>
        ) : null}
        <Serving a={a} />
      </TableCell>
      <TableCell>
        <Outcome a={a} />
      </TableCell>
      <TableCell>
        <Class a={a} />
      </TableCell>
    </TableRow>
    {a.failed ? (
      <TableRow>
        <TableCell colSpan={3} className="pt-0 whitespace-normal">
          {a.errorLine ? (
            <>
              <div className="text-xs text-muted-foreground">Error line</div>
              <ErrorLine line={a.errorLine} />
            </>
          ) : null}
          <div className="mt-2">
            <RerunLink runId={runId} />
          </div>
        </TableCell>
      </TableRow>
    ) : null}
  </Fragment>
);

/** A narrow screen's list of the apps, a card each */
const AppCards = ({
  apps,
  runId
}: {
  apps: readonly DeployAppRow[];
  runId: number;
}) => (
  <div className="flex flex-col gap-2 px-4 md:hidden" data-apps="cards">
    {apps.map((a) => (
      <Card
        key={a.key}
        className="min-w-0 gap-2 px-4 py-3"
        data-app-result={a.name}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 font-mono text-xs font-semibold wrap-anywhere">
            {a.name}
          </span>
          <Outcome a={a} />
        </div>
        {a.tenant ? (
          <span className="text-xs text-muted-foreground">{a.tenant}</span>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="flex items-center gap-1.5">
            <span className="text-muted-foreground">Class</span>
            <Class a={a} />
          </span>
          <Serving a={a} />
        </div>
        {a.failed ? (
          <>
            {a.errorLine ? <ErrorLine line={a.errorLine} /> : null}
            <RerunLink runId={runId} />
          </>
        ) : null}
      </Card>
    ))}
  </div>
);

/** The pane of a run on the Deploys tab: what it was, and what happened to each app it deployed */
export const DeployRunPane = ({ run, apps, now, onClose }: Props) => (
  <aside
    aria-label={`Deploy run ${run.runId}`}
    className="flex w-full min-w-0 flex-col gap-4 xl:-m-1 xl:w-96 xl:flex-none xl:overflow-y-auto xl:p-1 xl:*:shrink-0"
  >
    <div className="xl:hidden">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        data-pane="back"
        onClick={onClose}
      >
        <ArrowLeft data-icon="inline-start" />
        Back to Deploys
      </Button>
    </div>
    <div className="flex flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <span className="font-mono text-xs">#{run.runId}</span>
          <StatusBadge tone={run.tone}>{run.label}</StatusBadge>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="max-xl:hidden"
          aria-label="Close pane"
          data-pane="close"
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
      <h2
        id={PANE_TITLE}
        tabIndex={-1}
        className="text-base leading-snug font-semibold outline-none"
      >
        Deploy run #{run.runId}
      </h2>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" asChild>
          <a href={runUrl(run.runId)} target="_blank" rel="noopener noreferrer">
            Open run
            <ExternalLink data-icon="inline-end" />
          </a>
        </Button>
      </div>
    </div>
    <Card className="gap-2 px-4 py-3">
      <dl className="grid grid-cols-3 gap-x-3 gap-y-1.5 text-xs">
        <dt className="text-muted-foreground">Commit</dt>
        <dd className="col-span-2 font-mono">{run.sha ?? NONE}</dd>
        <dt className="text-muted-foreground">Started</dt>
        <dd className="col-span-2">
          {run.startedAt === null
            ? NONE
            : dayTime(run.startedAt, now.getTime())}
        </dd>
        <dt className="text-muted-foreground">Took</dt>
        <dd className="col-span-2 font-mono">
          {run.durationMs === null ? NONE : elapsed(run.durationMs)}
        </dd>
      </dl>
    </Card>
    <Card className="gap-2 px-0 py-3" data-section="apps">
      <h3 className="px-4 text-sm font-semibold">Per-app results</h3>
      {apps === null || apps.length === 0 ? (
        <p className="px-4 text-sm text-muted-foreground">
          No per-app results for this run
        </p>
      ) : (
        <>
          <div className="max-md:hidden">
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
                  <AppRows key={a.key} a={a} runId={run.runId} />
                ))}
              </TableBody>
            </Table>
          </div>
          <AppCards apps={apps} runId={run.runId} />
        </>
      )}
    </Card>
  </aside>
);
