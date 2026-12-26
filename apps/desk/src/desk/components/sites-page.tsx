import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from '@codeware/shared/ui/shadcn/components/collapsible';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import { Tabs, TabsTrigger } from '@codeware/shared/ui/shadcn/components/tabs';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { cn } from '@codeware/shared/util/ui';
import { cva } from 'class-variance-authority';
import {
  ChevronDown,
  CircleX,
  Globe,
  LoaderCircle,
  Minus,
  TriangleAlert
} from 'lucide-react';
import { type KeyboardEvent, type ReactNode } from 'react';

import { type Tone, mailCell } from '../../tenants/cells';
import { TENANTS_STALE_MIN, type TenantsView } from '../../tenants/status';
import { type PrCommandState, triageCommandStates } from '../commands';
import { NONE, ageText, dayTime, elapsed, plural } from '../format';
import type { SentryClosed, SentryRow } from '../model';
import {
  type DeskState,
  SITES_TABS,
  SITES_TAB_TITLE,
  type SitesTab
} from '../state';
import type { Press } from '../view/needs-buttons';
import type { Motion } from '../view/overview';
import {
  type DeployRow,
  type DriftRow,
  type PreviewRow,
  type ProblemRow,
  type SiteRow,
  type SiteState,
  deployRows,
  deployRunOf,
  driftRows,
  previewRows,
  previewsUnread,
  problemRows,
  siteRows,
  sitesCounts
} from '../view/sites';

import { CopyCommand, type OnCopy } from './copy-command';
import { PaneList, PaneRow } from './detail-pane';
import { Prn } from './links';
import { Loading, Nothing } from './states';
import { StatusBadge } from './status-badge';
import { TabPanel, TabStrip } from './tab-panel';

type Props = {
  state: DeskState;
  tenants: TenantsView;
  now: Date;
  /** What is happening to the sites now */
  motions: readonly Motion[];
  /** The open `sentry` tickets, for who holds a degraded site's issue */
  sentry: readonly SentryRow[];
  /** The closed ones, for an issue that came back after its ticket closed */
  sentryClosed: readonly SentryClosed[];
  onTab: (tab: SitesTab) => void;
  /** Opens the pane of a site; the pane's own close sends null */
  onSelect: (key: string) => void;
  onPress: (press: Press) => void;
  /** Asks the scheduler to triage a Sentry issue into a ticket */
  onTriage: (shortId: string) => void;
  /** Copies a fix command, or selects it when the clipboard is blocked */
  onCopy: OnCopy;
  /** The pane of the selected site; drawn beside the table, or instead of it on a narrow screen */
  pane: ReactNode | null;
};

const STATE_TEXT: Record<SiteState, string> = {
  up: 'up',
  motion: 'updating',
  degraded: 'degraded',
  down: 'down',
  off: 'off'
};

const stateText = cva('flex items-center gap-1.5 text-sm', {
  variants: {
    state: {
      up: '',
      motion: 'text-info-text',
      degraded: 'text-warn-text',
      down: 'text-bad-text',
      off: 'text-muted-foreground'
    } satisfies Record<SiteState, string>
  }
});

/** The mark of a site's state: a dot, a turning ring, a triangle, a cross or a dash */
export const StateMark = ({ state }: { state: SiteState }) => {
  switch (state) {
    case 'up':
      return <span className="size-2 rounded-full bg-ok" aria-hidden="true" />;
    case 'motion':
      return (
        <LoaderCircle
          className="size-3.5 motion-safe:animate-spin"
          aria-hidden="true"
        />
      );
    case 'degraded':
      return <TriangleAlert className="size-3.5" aria-hidden="true" />;
    case 'down':
      return <CircleX className="size-3.5" aria-hidden="true" />;
    case 'off':
      return <Minus className="size-3.5" aria-hidden="true" />;
  }
};

/** A state as its mark and word */
export const StateLabel = ({ state }: { state: SiteState }) => (
  <span className={stateText({ state })} data-site-state={state}>
    <StateMark state={state} />
    {STATE_TEXT[state]}
  </span>
);

const appTone = cva('text-xs', {
  variants: {
    tone: {
      ok: 'text-muted-foreground',
      warn: 'text-warn-text',
      bad: 'text-bad-text',
      info: 'text-info-text',
      review: 'text-review-text',
      muted: 'text-muted-foreground'
    }
  }
});

const versionText = (v: SiteRow['version']): string =>
  v.sha === null
    ? NONE
    : v.to
      ? `${v.sha} → ${v.to}`
      : v.behind
        ? `${v.sha} · behind`
        : v.behind === false
          ? `${v.sha} · current`
          : v.sha;

const certText = (c: SiteRow['cert']): string =>
  c === null
    ? NONE
    : c.state === 'ok'
      ? 'ok'
      : c.state === 'pending'
        ? `${c.pending} pending`
        : 'unknown';

const healthText = (h: SiteRow['health']): string =>
  h === null
    ? NONE
    : h.failing
      ? `${h.failing} failing`
      : h.ms === null
        ? 'ok'
        : `ok · ${h.ms} ms`;

const AppCell = ({ app }: { app: SiteRow['cms'] }) =>
  app ? (
    <span className={appTone({ tone: app.tone })}>{app.text}</span>
  ) : (
    <span className="text-muted-foreground">{NONE}</span>
  );

/**
 * The columns that give way when the list is narrow, by the list's own width: a phone, or a
 * pane open beside it. Site, State, Version and Health always stay
 */
export const HIDE = {
  apps: '@max-4xl:hidden',
  edge: '@max-3xl:hidden'
} as const;

const mailTone: Record<Tone, string> = {
  ok: 'text-muted-foreground',
  wait: 'text-warn-text',
  bad: 'text-bad-text',
  muted: 'text-muted-foreground'
};

const SiteLine = ({
  r,
  now,
  selected,
  onSelect
}: {
  r: SiteRow;
  now: Date;
  selected: boolean;
  onSelect: (key: string) => void;
}) => {
  const mail = mailCell(r.mail, now);
  const key = (e: KeyboardEvent<HTMLTableRowElement>) => {
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onSelect(r.key);
    }
  };
  return (
    <TableRow
      id={`sites-row-${r.key}`}
      tabIndex={0}
      className="cursor-pointer"
      data-site={r.key}
      data-state={selected ? 'selected' : undefined}
      aria-current={selected ? 'true' : undefined}
      onClick={() => onSelect(r.key)}
      onKeyDown={key}
    >
      <TableCell>
        <div className="font-semibold">{r.name}</div>
        <div className="truncate font-mono text-xs text-muted-foreground">
          {r.apps.join(' · ')}
        </div>
      </TableCell>
      <TableCell>
        <StateLabel state={r.state} />
        {r.why ? (
          <div
            className="max-w-48 truncate text-xs text-muted-foreground"
            title={
              r.why.evidence ? `${r.why.why} · ${r.why.evidence}` : r.why.why
            }
            data-site-why
          >
            {r.why.why}
          </div>
        ) : null}
      </TableCell>
      <TableCell className={HIDE.apps}>
        <AppCell app={r.cms} />
      </TableCell>
      <TableCell className={HIDE.apps}>
        <AppCell app={r.headless} />
      </TableCell>
      <TableCell className="font-mono text-xs">
        {versionText(r.version)}
      </TableCell>
      <TableCell className={`text-xs text-muted-foreground ${HIDE.edge}`}>
        {certText(r.cert)}
      </TableCell>
      <TableCell className={`text-xs text-muted-foreground ${HIDE.edge}`}>
        {r.gate ?? NONE}
      </TableCell>
      <TableCell className="text-xs text-muted-foreground">
        {healthText(r.health)}
      </TableCell>
      <TableCell
        className={`text-xs ${mailTone[mail.tone]} ${HIDE.apps}`}
        data-site-mail
      >
        {mail.text}
      </TableCell>
    </TableRow>
  );
};

const SitesTable = ({
  rows,
  now,
  selected,
  onSelect
}: {
  rows: readonly SiteRow[];
  now: Date;
  selected: string | null;
  onSelect: (key: string) => void;
}) => (
  <Table label={SITES_TAB_TITLE.sites}>
    <TableHeader>
      <TableRow>
        <TableHead>Site</TableHead>
        <TableHead>State</TableHead>
        <TableHead className={HIDE.apps}>cms</TableHead>
        <TableHead className={HIDE.apps}>headless</TableHead>
        <TableHead>Version</TableHead>
        <TableHead className={HIDE.edge}>Cert</TableHead>
        <TableHead className={HIDE.edge}>Gate</TableHead>
        <TableHead>Health</TableHead>
        <TableHead className={HIDE.apps}>Mail</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {rows.map((r) => (
        <SiteLine
          key={r.key}
          r={r}
          now={now}
          selected={selected === r.key}
          onSelect={onSelect}
        />
      ))}
    </TableBody>
  </Table>
);

/** Triage for a Sentry issue no ticket holds, or where the command stands */
const Triage = ({
  shortId,
  state,
  sent,
  onTriage
}: Pick<Props, 'state' | 'onTriage'> & {
  shortId: string;
  sent: PrCommandState | undefined;
}) => {
  const c = state.controls;
  const note =
    c.triageNotes.get(shortId) ?? (sent?.state === 'refused' ? sent.note : '');
  const text =
    sent?.state === 'pending'
      ? 'Triage requested'
      : sent?.state === 'applied'
        ? 'Triage queued'
        : c.triageSending.has(shortId)
          ? 'Requesting…'
          : 'Triage';
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-triage={shortId}
        disabled={
          c.triageSending.has(shortId) ||
          sent?.state === 'pending' ||
          sent?.state === 'applied'
        }
        onClick={() => onTriage(shortId)}
      >
        {text}
      </Button>
      {note ? (
        <span className="text-xs text-muted-foreground">{note}</span>
      ) : null}
    </span>
  );
};

const Problems = ({
  rows,
  state,
  now,
  onSelect,
  onPress,
  onTriage
}: Pick<Props, 'state' | 'now' | 'onSelect' | 'onPress' | 'onTriage'> & {
  rows: readonly ProblemRow[];
}) => {
  if (!rows.length) return <Nothing title="No open problem" icon={<Globe />} />;
  const can = state.controls.target !== null;
  const commands = triageCommandStates(
    state.data.deskCommands ?? [],
    now.getTime()
  );
  return (
    <div className="flex flex-col gap-2">
      {rows.map((p) => (
        <Collapsible key={p.key} asChild>
          <Card
            className="gap-2 px-4 py-3 ring-border"
            data-problem-key={p.key}
            data-severity={p.severity}
          >
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge tone={p.severity === 'down' ? 'bad' : 'warn'}>
                {p.severity}
              </StatusBadge>
              <span className="min-w-0 flex-1 font-semibold">{p.title}</span>
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0"
                onClick={() => onSelect(p.row)}
              >
                {p.name}
              </Button>
              {p.since === null ? null : (
                <span className="font-mono text-xs text-muted-foreground">
                  {shortAge((now.getTime() - p.since) / 6e4)}
                </span>
              )}
            </div>
            {p.evidence[0] ? (
              <p className="text-sm text-muted-foreground">{p.evidence[0]}</p>
            ) : null}
            {p.motion ? (
              <span
                className="flex items-center gap-2 text-xs text-info-text"
                data-motion={p.motion.kind}
              >
                <LoaderCircle
                  className="size-3.5 motion-safe:animate-spin"
                  aria-hidden="true"
                />
                {p.motion.label}
                <span className="ml-auto font-mono text-muted-foreground">
                  started {dayTime(p.motion.since, now.getTime())} ·{' '}
                  {elapsed(now.getTime() - p.motion.since)}
                </span>
              </span>
            ) : null}
            {p.ticket ? (
              <span className="flex items-center gap-1 text-xs">
                {p.ticket.closed ? (
                  <span className="text-muted-foreground" data-came-back>
                    Came back after
                  </span>
                ) : null}
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto w-fit p-0 font-mono"
                  data-ticket={p.ticket.id}
                  onClick={() =>
                    onPress({ kind: 'url', url: p.ticket?.url ?? '' })
                  }
                >
                  {p.ticket.id}
                </Button>
                {p.ticket.closed ? (
                  <span className="text-muted-foreground">
                    ({p.ticket.closed})
                  </span>
                ) : null}
              </span>
            ) : null}
            {p.triage !== null && can ? (
              <Triage
                shortId={p.triage}
                state={state}
                sent={commands.get(p.triage)}
                onTriage={onTriage}
              />
            ) : null}
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-fit text-muted-foreground"
              >
                Why and what to do
                <ChevronDown />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col gap-2 text-sm">
              <ul className="flex flex-col gap-1">
                {p.evidence.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">{p.threshold}</p>
              <ul className="flex list-disc flex-col gap-1 pl-5">
                {p.actions.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {p.link ? (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto w-fit p-0"
                  onClick={() =>
                    onPress({ kind: 'url', url: p.link?.href ?? '' })
                  }
                >
                  {p.link.text}
                </Button>
              ) : null}
            </CollapsibleContent>
          </Card>
        </Collapsible>
      ))}
    </div>
  );
};

const Drift = ({
  rows,
  now
}: Pick<Props, 'now'> & { rows: readonly DriftRow[] }) => {
  if (!rows.length)
    return <Nothing title="The last sweep found no drift" icon={<Globe />} />;
  return (
    <Table label={SITES_TAB_TITLE.drift}>
      <TableHeader>
        <TableRow>
          <TableHead>Finding</TableHead>
          <TableHead className="max-lg:hidden">Rule</TableHead>
          <TableHead>Fix</TableHead>
          <TableHead className="max-lg:hidden">Swept</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((d) => (
          <TableRow key={d.key} data-drift={d.key}>
            <TableCell className="max-w-0 whitespace-normal">
              <div>{d.message}</div>
              {d.subject ? (
                <div className="font-mono text-xs text-muted-foreground">
                  {d.subject}
                </div>
              ) : null}
            </TableCell>
            <TableCell className="font-mono text-xs text-muted-foreground max-lg:hidden">
              {d.rule}
            </TableCell>
            <TableCell className="font-mono text-xs whitespace-normal">
              {d.fix}
            </TableCell>
            <TableCell className="text-xs text-muted-foreground max-lg:hidden">
              {ageText((now.getTime() - Date.parse(d.at)) / 6e4)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};

const DeployLine = ({
  r,
  now,
  selected,
  onSelect
}: {
  r: DeployRow;
  now: Date;
  selected: boolean;
  onSelect: (key: string) => void;
}) => {
  const key = (e: KeyboardEvent<HTMLTableRowElement>) => {
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onSelect(r.key);
    }
  };
  return (
    <TableRow
      id={`sites-row-${r.key}`}
      tabIndex={0}
      className="cursor-pointer"
      data-run={r.runId}
      data-state={selected ? 'selected' : undefined}
      aria-current={selected ? 'true' : undefined}
      onClick={() => onSelect(r.key)}
      onKeyDown={key}
    >
      <TableCell className="font-mono text-xs">#{r.runId}</TableCell>
      <TableCell className="font-mono text-xs">{r.sha ?? NONE}</TableCell>
      <TableCell>
        <StatusBadge tone={r.tone}>{r.label}</StatusBadge>
      </TableCell>
      <TableCell className="text-xs text-muted-foreground">
        {r.startedAt === null ? NONE : dayTime(r.startedAt, now.getTime())}
      </TableCell>
      <TableCell className="font-mono text-xs text-muted-foreground max-lg:hidden">
        {r.durationMs === null ? NONE : elapsed(r.durationMs)}
      </TableCell>
      <TableCell className="text-xs text-muted-foreground max-lg:hidden">
        {[r.event, r.branch].filter(Boolean).join(' · ') || NONE}
      </TableCell>
    </TableRow>
  );
};

const Deploys = ({
  state,
  now,
  onSelect
}: Pick<Props, 'state' | 'now' | 'onSelect'>) => {
  if (state.data.deployRuns === null) return <Loading />;
  const rows = deployRows(state.data.deployRuns, now);
  if (!rows.length)
    return <Nothing title="No deploy run yet" icon={<Globe />} />;
  // A key of an older attempt opens the rerun's row, so that row reads as selected
  const selectedKey = state.ui.sitesKey
    ? (deployRunOf(rows, state.ui.sitesKey)?.key ?? null)
    : null;
  return (
    <Table label="Deploy runs">
      <TableHeader>
        <TableRow>
          <TableHead>Run</TableHead>
          <TableHead>Commit</TableHead>
          <TableHead>Result</TableHead>
          <TableHead>Started</TableHead>
          <TableHead className="max-lg:hidden">Took</TableHead>
          <TableHead className="max-lg:hidden">Event</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <DeployLine
            key={r.key}
            r={r}
            now={now}
            selected={selectedKey === r.key}
            onSelect={onSelect}
          />
        ))}
      </TableBody>
    </Table>
  );
};

const Previews = ({
  rows,
  unread,
  now,
  onCopy
}: Pick<Props, 'now' | 'onCopy'> & {
  rows: readonly PreviewRow[];
  /** Why the preview apps may be missing; null when all were read */
  unread: string | null;
}) => {
  if (!rows.length)
    return unread ? (
      <Nothing title="Previews not read" icon={<Globe />}>
        The preview apps could not be read ({unread}).
      </Nothing>
    ) : (
      <Nothing title="No preview app" icon={<Globe />}>
        No preview app is running.
      </Nothing>
    );
  return (
    <>
      {unread ? (
        <p className="px-4 py-2 text-xs text-warn-text" role="status">
          This list may be incomplete: the preview apps could not all be read (
          {unread}).
        </p>
      ) : null}
      <Table label="Preview apps">
        <TableHeader>
          <TableRow>
            <TableHead>App</TableHead>
            <TableHead>Pull request</TableHead>
            <TableHead>State</TableHead>
            <TableHead className="max-lg:hidden">Age</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((p) => (
            <TableRow key={p.app} data-preview={p.app}>
              <TableCell className="font-mono text-xs whitespace-normal">
                <div>{p.app}</div>
                {p.orphan !== null ? (
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <StatusBadge tone="warn">orphaned</StatusBadge>
                    <CopyCommand command={p.orphan} onCopy={onCopy} />
                  </div>
                ) : null}
              </TableCell>
              <TableCell>
                <Prn n={p.pr} />
              </TableCell>
              <TableCell>
                {p.state ? (
                  <StatusBadge tone={p.state.tone}>{p.state.text}</StatusBadge>
                ) : (
                  NONE
                )}
              </TableCell>
              <TableCell className="text-xs text-muted-foreground max-lg:hidden">
                {p.at === null ? NONE : ageText((now.getTime() - p.at) / 6e4)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
};

/** The line above the tab: how fresh the facts are, and what is in motion */
const Freshness = ({
  tenants,
  motions
}: {
  tenants: TenantsView;
  motions: readonly Motion[];
}) => {
  const stale = tenants.kind === 'ready' && tenants.stale;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {stale ? (
        <span className="text-xs text-warn-text" role="status">
          {tenants.ageMin === null
            ? 'The platform data carries no readable time, so it may be stale'
            : `Last written ${ageText(tenants.ageMin)}, more than ${TENANTS_STALE_MIN} min ago: the NUC may be down`}
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">
          {tenants.kind !== 'ready'
            ? 'Facts from the NUC every 10 min'
            : `Facts from the NUC every 10 min · last written ${ageText(tenants.ageMin ?? 0)}`}
        </span>
      )}
      {motions.length ? (
        <span className="ml-auto" data-motions={motions.length}>
          <StatusBadge tone="info">
            {plural(motions.length, 'change', 'changes')} in motion
          </StatusBadge>
        </span>
      ) : null}
    </div>
  );
};

/** The Sites page: a tab per view of production, each a table, and the pane of the selected site beside it */
export const SitesPage = ({
  state,
  tenants,
  now,
  motions,
  sentry,
  sentryClosed,
  onTab,
  onSelect,
  onPress,
  onTriage,
  onCopy,
  pane
}: Props) => {
  const tab = state.ui.sitesTab;
  const selected = state.ui.sitesKey !== null && pane !== null;
  const rows = siteRows(tenants, motions, sentry, sentryClosed);
  const problems = problemRows(tenants, motions, sentry, sentryClosed);
  const drift = driftRows(tenants);
  const previews = previewRows(tenants);
  const counts = sitesCounts({ sites: rows, problems, drift, previews });
  return (
    <PaneRow>
      <PaneList
        className={cn(
          // A pane takes the whole page on a screen too narrow to hold both
          selected && 'max-xl:hidden'
        )}
      >
        <Tabs
          className="gap-3"
          value={tab}
          onValueChange={(v) => {
            const next = SITES_TABS.find((t) => t === v);
            if (next) onTab(next);
          }}
        >
          <TabStrip tab={tab}>
            {SITES_TABS.map((t) => (
              <TabsTrigger key={t} value={t} data-tab={t} className="px-3">
                {SITES_TAB_TITLE[t]}
                {tenants.kind !== 'loading' && counts[t] !== null ? (
                  <span className="font-mono text-xs text-muted-foreground">
                    {counts[t]}
                  </span>
                ) : null}
              </TabsTrigger>
            ))}
          </TabStrip>
          <TabPanel tab={tab} className="flex min-w-0 flex-col gap-3">
            <Freshness tenants={tenants} motions={motions} />
            {state.errors.has('list:sentry') ? (
              <p
                className="text-xs text-muted-foreground"
                data-closed-sentry-unread
              >
                The closed Sentry tickets couldn&apos;t load from Linear, so a
                problem that came back may show no ticket.
              </p>
            ) : null}
            {tenants.kind === 'ready' && tab === 'problems' ? (
              <Problems
                rows={problems}
                state={state}
                now={now}
                onSelect={onSelect}
                onPress={onPress}
                onTriage={onTriage}
              />
            ) : (
              <Card className="gap-0 py-0 ring-border">
                {tenants.kind === 'loading' ? (
                  <Loading />
                ) : tenants.kind === 'empty' ? (
                  <Nothing title="No platform data yet" icon={<Globe />}>
                    The NUC writes it every 10 minutes.
                  </Nothing>
                ) : tab === 'sites' ? (
                  rows.length ? (
                    <SitesTable
                      rows={rows}
                      now={now}
                      selected={state.ui.sitesKey}
                      onSelect={onSelect}
                    />
                  ) : (
                    <Nothing title="No site is recorded yet" icon={<Globe />} />
                  )
                ) : tab === 'drift' ? (
                  <Drift rows={drift} now={now} />
                ) : tab === 'deploys' ? (
                  <Deploys state={state} now={now} onSelect={onSelect} />
                ) : (
                  <Previews
                    rows={previews}
                    unread={previewsUnread(tenants)}
                    now={now}
                    onCopy={onCopy}
                  />
                )}
              </Card>
            )}
          </TabPanel>
        </Tabs>
      </PaneList>
      {selected ? pane : null}
    </PaneRow>
  );
};
