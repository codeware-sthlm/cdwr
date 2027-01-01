import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle
} from '@codeware/shared/ui/shadcn/components/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from '@codeware/shared/ui/shadcn/components/collapsible';
import { cn } from '@codeware/shared/util/ui';
import { cva } from 'class-variance-authority';
import { Check, ChevronRight } from 'lucide-react';
import { Fragment, type ReactNode, useState } from 'react';

import type { DoneSection } from '../commands';
import { isAgentLabel } from '../constants';
import { dayTime, seenAgo } from '../format';
import type { Model } from '../model';
import type { DeskState } from '../state';
import type { LiveState, LiveTarget, PlanStep } from '../types';
import { type Press, rowButtons } from '../view/needs-buttons';
import {
  type ApplyRow,
  type GapRow,
  type HistoryRow,
  type PaneView,
  type RelativeRow,
  type Relatives,
  type Stand,
  paneOf
} from '../view/pane';
import { AGENT_BADGE, type StatusTone } from '../view/queue';
import type { WaitRow } from '../view/waiting';

import type { OnCopy } from './copy-command';
import { DetailPane } from './detail-pane';
import { ApplyExtras, DropControl, type DropCtx, dropCtx } from './drop';
import { DismissedGaps, OpenGaps } from './gaps';
import { Inline } from './links';
import { type MoreItem, MoreMenu } from './more-menu';
import { FindingsPart } from './review';
import { PressButton } from './row-actions';
import { PrMark, StatusBadge, textTone } from './status-badge';

type Props = {
  m: Model;
  state: DeskState;
  now: Date;
  ticket: string;
  onClose: () => void;
  onPress: (press: Press) => void;
  /** The wait rows, worked out once a render */
  waits: readonly WaitRow[];
  /** Reads the agent's latest comment again, after it failed */
  onNote: (ticket: string) => void;
  /** Opens the Activity page filtered on the ticket */
  onActivity: (ticket: string) => void;
  /** Dismisses a finding of the review; the note may be empty */
  onDismiss: (finding: string, note: string) => void;
  /** Drops an open hand-off or Apply list line of a ticket; the reason may be empty */
  onDrop: (ticket: string, item: string, note: string) => void;
  /** Ticks an open line of a ticket done, in the hand-off checklist or the steps due before the merge */
  onDone: (ticket: string, item: string, section: DoneSection) => void;
  /** Copies a gap's fix command, or selects it when the clipboard is blocked */
  onCopy: OnCopy;
};

/** A Linear label's tone, by its name without the `agent:` prefix; muted unless it is an Agent label */
export const labelTone = (label: string): StatusTone => {
  // A blocked ticket stands out, though `blocked` is no agent label
  if (label === 'blocked') return 'bad';
  const agent = `agent:${label}`;
  return isAgentLabel(agent) ? AGENT_BADGE[agent].tone : 'muted';
};

const Labels = ({ labels }: { labels: readonly string[] }) => (
  <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Labels">
    {labels.map((l) => (
      <StatusBadge key={l} tone={labelTone(l)}>
        {l}
      </StatusBadge>
    ))}
  </div>
);

/** The hand-offs still open, each with Drop and Done once the ticket is merged, and Done alone on a step due before the merge */
const Handoffs = ({
  ticket,
  items,
  drop,
  mode
}: {
  ticket: string;
  items: readonly string[];
  drop: DropCtx;
  mode: DoneSection | null;
}) => (
  <ul className="grid gap-2 text-xs">
    {items.map((h, n) => (
      <li key={n} className="grid min-w-0 gap-1">
        <span>
          <Inline text={h} />
        </span>
        {mode ? (
          <DropControl
            key={h}
            ctx={drop}
            ticket={ticket}
            item={h}
            mode={mode}
          />
        ) : null}
      </li>
    ))}
  </ul>
);

/** The Apply list, each line in its state, with Drop on an open one of a merged ticket */
const ApplyList = ({
  ticket,
  rows,
  drop,
  done,
  completedAt
}: {
  ticket: string;
  rows: readonly ApplyRow[];
  drop: DropCtx;
  done: boolean;
  completedAt: string | null;
}) => (
  <ul className="grid gap-2 text-xs">
    {rows.map(({ item, label, tone, note }, n) => (
      <li key={n} className="grid min-w-0 gap-1">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <code>{item.spec}</code>
          <StatusBadge tone={tone}>{label}</StatusBadge>
          {note ? <span className="text-muted-foreground">{note}</span> : null}
        </span>
        <ApplyExtras
          ctx={drop}
          a={item}
          ticket={ticket}
          completedAt={completedAt}
          droppable={done}
        />
      </li>
    ))}
  </ul>
);

const LIVE_TONE: Readonly<Record<LiveTarget['state'], StatusTone>> = {
  live: 'ok',
  deploying: 'info',
  failed: 'bad',
  'not affected': 'muted',
  unknown: 'warn'
};

/** Where a merged ticket's merge commit is live: a row per target, and when the scheduler read it */
const LiveRows = ({ live, now }: { live: LiveState; now: Date }) => (
  <>
    <ul className="grid gap-2 text-xs">
      {live.targets.map((t) => (
        <li key={t.target} className="grid min-w-0 gap-1">
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="font-medium">{t.target}</span>
            <StatusBadge tone={LIVE_TONE[t.state]}>{t.state}</StatusBadge>
            {t.sha ? (
              <code className="font-mono">{t.sha.slice(0, 7)}</code>
            ) : null}
            {t.run ? (
              <a
                className="underline"
                href={t.run}
                target="_blank"
                rel="noopener noreferrer"
              >
                run
              </a>
            ) : null}
          </span>
          {t.reason ? (
            <span className="text-muted-foreground">{t.reason}</span>
          ) : null}
        </li>
      ))}
    </ul>
    <p className="mt-2 text-xs text-muted-foreground">
      read {seenAgo(live.at, now)}
    </p>
  </>
);

const GapList = ({ rows }: { rows: readonly GapRow[] }) => (
  <dl className="grid grid-cols-3 gap-x-3 gap-y-1.5 text-xs">
    {rows.map((g) => (
      <div key={g.id} className="col-span-3 grid grid-cols-subgrid">
        <dt className="text-muted-foreground">{g.kind}</dt>
        <dd className="col-span-2 min-w-0">{g.text}</dd>
      </div>
    ))}
  </dl>
);

const mark = cva(
  'flex size-4 flex-none items-center justify-center rounded-sm border',
  {
    variants: {
      mark: {
        done: 'border-ok bg-ok text-primary-foreground',
        now: 'border-2 border-foreground',
        next: 'border-border'
      } satisfies Record<PlanStep['mark'], string>
    }
  }
);

/**
 * A card of the pane; a `collapsible` one folds from a chevron on its title and starts open.
 * A folded card stays mounted, so what is typed in it survives; `footer` stays visible.
 */
export const Section = ({
  title,
  aside,
  collapsible = false,
  footer,
  children
}: {
  title: string;
  aside?: string;
  collapsible?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) => {
  const [open, setOpen] = useState(true);
  const shown = !collapsible || open;
  return (
    <Collapsible open={shown} onOpenChange={setOpen}>
      <Card className="gap-2 py-3 ring-border">
        <CardHeader className="flex items-center gap-2 px-4">
          {collapsible ? (
            // A plain title with a chevron, no button background, like the other cards' titles
            <CollapsibleTrigger className="flex items-center gap-1 rounded-sm text-xs font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
              <ChevronRight
                className={cn(
                  'size-3.5 transition-transform',
                  open && 'rotate-90'
                )}
              />
              {title}
            </CollapsibleTrigger>
          ) : (
            <CardTitle className="text-xs font-semibold text-muted-foreground">
              {title}
            </CardTitle>
          )}
          {aside ? (
            <span className="ml-auto font-mono text-xs text-muted-foreground">
              {aside}
            </span>
          ) : null}
        </CardHeader>
        {/* Mounted while folded, so `hidden` is ours to set */}
        <CollapsibleContent forceMount hidden={!shown}>
          <CardContent className="px-4 text-sm">{children}</CardContent>
        </CollapsibleContent>
        {footer ? <CardContent className="px-4">{footer}</CardContent> : null}
      </Card>
    </Collapsible>
  );
};

/** One ticket next to this one: a button that opens its pane */
const RelativeLine = ({
  row,
  onPress
}: {
  row: RelativeRow;
  onPress: (press: Press) => void;
}) => (
  <li>
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="-mx-2 h-auto w-full justify-start gap-2 px-2 py-1 text-left text-xs font-normal"
      onClick={() => onPress({ kind: 'ticket', ticket: row.id })}
    >
      <span className="font-mono">{row.id}</span>
      <span className="min-w-0 flex-1 truncate">{row.title}</span>
      {row.state ? (
        <StatusBadge tone={row.state.tone}>{row.state.label}</StatusBadge>
      ) : null}
    </Button>
  </li>
);

/** The parent, then the sub-issues or the siblings, each opening its own pane */
const RelativeList = ({
  relatives,
  onPress
}: {
  relatives: Relatives;
  onPress: (press: Press) => void;
}) => {
  const groups: [string, readonly RelativeRow[]][] = [
    ['Parent', relatives.parent ? [relatives.parent] : []],
    ['Sub-issues', relatives.children],
    ['Siblings', relatives.siblings]
  ];
  return (
    <div className="grid gap-2">
      {groups
        .filter(([, rows]) => rows.length)
        .map(([label, rows]) => (
          <div key={label} className="grid gap-1">
            <span className="text-xs text-muted-foreground">{label}</span>
            <ul className="grid grid-cols-1" aria-label={label}>
              {rows.map((r) => (
                <RelativeLine key={r.id} row={r} onPress={onPress} />
              ))}
            </ul>
          </div>
        ))}
      {relatives.truncated ? (
        <p className="text-xs text-muted-foreground">
          The scheduler listed only part of this tree.
        </p>
      ) : null}
    </div>
  );
};

/** The newest events, newest first, each with its time and where it came from */
const HistoryList = ({
  rows,
  now
}: {
  rows: readonly HistoryRow[];
  now: Date;
}) => (
  <ol className="grid gap-1.5 text-xs" aria-label="History">
    {rows.map((h, n) => (
      <li key={n} className="flex min-w-0 items-baseline gap-2">
        <span className="flex-none font-mono text-muted-foreground">
          {dayTime(h.at, now.getTime())}
        </span>
        <span className="min-w-0 flex-1">{h.text}</span>
        <span className="flex-none text-muted-foreground">{h.source}</span>
      </li>
    ))}
  </ol>
);

/** The link to the Activity page filtered on the ticket */
const ActivityLink = ({
  ticket,
  onActivity
}: {
  ticket: string;
  onActivity: (ticket: string) => void;
}) => (
  <Button
    type="button"
    variant="link"
    size="sm"
    className="h-auto p-0 text-xs text-muted-foreground"
    onClick={() => onActivity(ticket)}
  >
    Activity for this ticket →
  </Button>
);

const Stands = ({ stands }: { stands: readonly Stand[] }) => (
  <dl className="grid grid-cols-3 gap-x-3 gap-y-1.5 text-xs">
    {stands.map((s, n) => (
      <div key={s.label + n} className="col-span-3 grid grid-cols-subgrid">
        <dt className="text-muted-foreground">{s.label}</dt>
        <dd className={cn('col-span-2 min-w-0', textTone({ tone: s.tone }))}>
          {s.value}
        </dd>
      </div>
    ))}
  </dl>
);

const Steps = ({ steps }: { steps: readonly PlanStep[] }) => (
  <ol className="flex flex-col gap-1.5 text-xs">
    {steps.map((s, n) => (
      <li
        key={n}
        className={cn(
          'flex min-h-6 items-center gap-2',
          s.mark === 'next' && 'text-muted-foreground'
        )}
        data-mark={s.mark}
      >
        <span className={mark({ mark: s.mark })} aria-hidden="true">
          {s.mark === 'done' ? <Check className="size-3" /> : null}
        </span>
        <span className="min-w-0 flex-1">{s.text}</span>
        {s.mark === 'now' ? (
          <span className="text-xs text-muted-foreground">running</span>
        ) : null}
      </li>
    ))}
  </ol>
);

/**
 * The button under the title that settles the ticket, and the rest behind a ⋯ on the header
 * line, so the ⋯ never sits alone on a row
 */
export const paneActions = ({
  m,
  state,
  now,
  view,
  onPress
}: Pick<Props, 'm' | 'state' | 'now' | 'onPress'> & {
  view: PaneView;
}): { actions: ReactNode; menu: ReactNode } => {
  const row = view.needs
    ? rowButtons(m, state, view.needs, now.getTime())
    : null;
  // An Open that would open this ticket is no button here
  const primary =
    row && row.primary.press.kind !== 'ticket' ? row.primary : null;
  const opens = (url: string): boolean =>
    (row?.menu ?? []).some(
      (i) => i.press.kind === 'url' && i.press.url === url
    );
  const rest: MoreItem[] = [
    ...(row?.menu ?? [])
      .filter((i) => i.press.kind !== 'snooze' && i.press.kind !== 'ticket')
      .map((i) => ({
        label: i.label,
        title: i.title,
        disabled: i.disabled,
        onSelect: () => onPress(i.press)
      })),
    ...(opens(view.url)
      ? []
      : [
          {
            label: 'Open in Linear',
            onSelect: () => onPress({ kind: 'url', url: view.url })
          }
        ]),
    ...(row?.menu ?? [])
      .filter((i) => i.press.kind === 'snooze')
      .map((i) => ({
        label: i.label,
        title: i.title,
        disabled: i.disabled,
        separated: true,
        onSelect: () => onPress(i.press)
      }))
  ];
  return {
    actions:
      primary || row?.note ? (
        <>
          {primary ? (
            <PressButton
              button={primary}
              primary={row?.emphasis ?? false}
              onPress={onPress}
            />
          ) : null}
          {row?.note ? (
            <p className="w-full text-xs text-muted-foreground" role="status">
              {row.note}
            </p>
          ) : null}
        </>
      ) : null,
    menu: <MoreMenu label={`More actions for ${view.id}`} items={rest} />
  };
};

/** The pane of a ticket on the Queue page: where it stands, its plan and what the agent last said */
export const TicketPane = ({
  m,
  state,
  now,
  ticket,
  onClose,
  onPress,
  waits,
  onNote,
  onActivity,
  onDismiss,
  onDrop,
  onDone,
  onCopy
}: Props) => {
  const view = paneOf(m, state, ticket, now, waits);
  const drop = dropCtx(m, state, now, onDrop, onDone, onPress);
  const watched = m.watch.get(ticket)?.entry;
  // Done on a step due before the merge lets the PR merge on its own, so only while the PR is open,
  // whatever the ticket's own state (the scheduler takes it on a Done ticket too)
  const prOpen =
    watched !== undefined &&
    watched.state !== 'merged' &&
    watched.state !== 'closed';
  const { controls } = state;
  const { actions, menu } = paneActions({ m, state, now, view, onPress });
  return (
    <DetailPane
      label={`Ticket ${ticket}`}
      header={
        <>
          <span className="font-mono text-sm font-semibold">{ticket}</span>
          {view.status ? (
            <StatusBadge tone={view.status.tone}>
              {view.status.label}
            </StatusBadge>
          ) : null}
          {view.pr ? (
            <Badge variant="muted">
              <PrMark number={view.pr.number} tone={view.pr.tone} />
            </Badge>
          ) : null}
        </>
      }
      title={view.title || ticket}
      menu={menu}
      actions={actions}
      onClose={onClose}
    >
      {view.known ? (
        // Keyed by the ticket, so another ticket's pane starts with every card open
        <Fragment key={ticket}>
          <Section title="Where it stands">
            <Stands stands={view.stands} />
            {view.labels.length ? <Labels labels={view.labels} /> : null}
          </Section>
          {view.relatives ? (
            <Section title="Relatives" collapsible>
              <RelativeList relatives={view.relatives} onPress={onPress} />
            </Section>
          ) : null}
          {view.findings.length ? (
            <Section title="AI review" collapsible>
              <FindingsPart
                findings={view.findings}
                can={controls.target !== null}
                dismissing={controls.dismissing}
                notes={controls.dismissNotes}
                onDismiss={onDismiss}
              />
            </Section>
          ) : null}
          {view.gaps.length || view.dismissedGaps.length ? (
            <Section title="Gaps">
              {view.gaps.length ? (
                <OpenGaps
                  rows={view.gaps}
                  can={controls.target !== null}
                  busy={controls.gapDismissing}
                  notes={controls.gapDismissNotes}
                  onPress={onPress}
                  onCopy={onCopy}
                />
              ) : null}
              <DismissedGaps
                rows={view.dismissedGaps}
                can={controls.target !== null}
                busy={controls.gapDismissing}
                notes={controls.gapDismissNotes}
                onPress={onPress}
              />
            </Section>
          ) : null}
          {view.candidates.length ? (
            <Section title="Candidates to check">
              <GapList rows={view.candidates} />
            </Section>
          ) : null}
          {view.before.length ? (
            <Section title="Before the merge">
              <Handoffs
                ticket={ticket}
                items={view.before}
                drop={drop}
                mode={prOpen ? 'before' : null}
              />
            </Section>
          ) : null}
          {view.handoffs.length ? (
            <Section title="Hand-offs">
              <Handoffs
                ticket={ticket}
                items={view.handoffs}
                drop={drop}
                mode={state.liveHandoffs.has(ticket) ? 'handoff' : null}
              />
            </Section>
          ) : null}
          {view.apply.length ? (
            <Section title="Apply list">
              <ApplyList
                ticket={ticket}
                rows={view.apply}
                drop={drop}
                done={view.done}
                completedAt={view.completedAt}
              />
            </Section>
          ) : null}
          {watched?.state === 'merged' && watched.live?.targets.length ? (
            <Section title="Where it is live">
              <LiveRows live={watched.live} now={now} />
            </Section>
          ) : null}
          {view.spend ? (
            <Section title="Spend" aside={view.spend.total} collapsible>
              <p className="text-xs text-muted-foreground">
                {view.spend.split}
              </p>
            </Section>
          ) : null}
          {view.steps.length ? (
            <Section
              title="Plan"
              aside={`${view.steps.filter((s) => s.mark === 'done').length} of ${view.steps.length}`}
            >
              <Steps steps={view.steps} />
            </Section>
          ) : null}
          <Section
            title="Latest from the agent"
            aside={
              view.note
                ? dayTime(Date.parse(view.note.at), now.getTime())
                : undefined
            }
          >
            <p
              className={cn(
                'text-xs leading-normal',
                !view.note &&
                  !view.noteFailed &&
                  !view.noteRead &&
                  'text-muted-foreground'
              )}
            >
              {view.note
                ? view.note.text
                : view.noteFailed
                  ? "Couldn't read the latest comment."
                  : view.noteRead
                    ? 'The agent has not commented on this ticket.'
                    : 'Loading…'}
            </p>
            {view.noteFailed && !view.note ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onNote(ticket)}
              >
                Retry
              </Button>
            ) : null}
            {view.history.length ? null : (
              <ActivityLink ticket={ticket} onActivity={onActivity} />
            )}
          </Section>
          {view.history.length ? (
            <Section
              title="History"
              collapsible
              footer={<ActivityLink ticket={ticket} onActivity={onActivity} />}
            >
              <HistoryList rows={view.history} now={now} />
            </Section>
          ) : null}
        </Fragment>
      ) : (
        <Section title="Where it stands">
          <p className="text-xs text-muted-foreground">
            The desk holds nothing more for this ticket.
          </p>
        </Section>
      )}
    </DetailPane>
  );
};
