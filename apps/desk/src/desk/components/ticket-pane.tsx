import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle
} from '@codeware/shared/ui/shadcn/components/card';
import { cn } from '@codeware/shared/util/ui';
import { cva } from 'class-variance-authority';
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';

import { dayTime } from '../format';
import type { Model } from '../model';
import type { DeskState } from '../state';
import type { PlanStep } from '../types';
import { type Press, rowButtons } from '../view/needs-buttons';
import {
  type ApplyRow,
  type GapRow,
  type PaneView,
  type Stand,
  paneOf
} from '../view/pane';
import type { StatusTone } from '../view/queue';
import type { WaitRow } from '../view/waiting';

import { DetailPane } from './detail-pane';
import { ApplyExtras, DropControl, type DropCtx, dropCtx } from './drop';
import { Inline } from './links';
import { type MoreItem, MoreMenu } from './more-menu';
import { FindingsPart } from './review';
import { PressButton } from './row-actions';
import { PrMark, StatusBadge } from './status-badge';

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
  /** Opens the Activity sheet filtered on the ticket */
  onActivity: (ticket: string) => void;
  /** Dismisses a finding of the review; the note may be empty */
  onDismiss: (finding: string, note: string) => void;
  /** Drops an open hand-off or Apply list line of a ticket; the reason may be empty */
  onDrop: (ticket: string, item: string, note: string) => void;
};

/** A Linear label's tone, by its name without the `agent:` prefix */
const LABEL_TONE: Readonly<Record<string, StatusTone>> = {
  ready: 'ok',
  working: 'info',
  review: 'review',
  'needs-input': 'warn',
  blocked: 'bad'
};

const Labels = ({ labels }: { labels: readonly string[] }) => (
  <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Labels">
    {labels.map((l) => (
      <StatusBadge key={l} tone={LABEL_TONE[l] ?? 'muted'}>
        {l}
      </StatusBadge>
    ))}
  </div>
);

/** The hand-offs still open, each with Drop once the ticket is merged */
const Handoffs = ({
  ticket,
  items,
  drop,
  droppable
}: {
  ticket: string;
  items: readonly string[];
  drop: DropCtx;
  droppable: boolean;
}) => (
  <ul className="grid gap-2 text-xs">
    {items.map((h, n) => (
      <li key={n} className="grid min-w-0 gap-1">
        <span>
          <Inline text={h} />
        </span>
        {droppable ? (
          <DropControl key={h} ctx={drop} ticket={ticket} item={h} />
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

const standTone = cva('', {
  variants: {
    tone: {
      ok: 'text-ok-text',
      warn: 'text-warn-text',
      bad: 'text-bad-text',
      info: 'text-info-text',
      review: 'text-review-text',
      muted: 'text-muted-foreground'
    }
  }
});

const mark = cva(
  'flex size-4 flex-none items-center justify-center rounded-sm border',
  {
    variants: {
      mark: {
        done: 'border-ok bg-ok text-primary-foreground',
        now: 'border-foreground border-2',
        next: 'border-border'
      } satisfies Record<PlanStep['mark'], string>
    }
  }
);

export const Section = ({
  title,
  aside,
  children
}: {
  title: string;
  aside?: string;
  children: ReactNode;
}) => (
  <Card className="ring-border gap-2 py-3">
    <CardHeader className="flex items-center gap-2 px-4">
      <CardTitle className="text-muted-foreground text-xs font-semibold">
        {title}
      </CardTitle>
      {aside ? (
        <span className="text-muted-foreground ml-auto font-mono text-xs">
          {aside}
        </span>
      ) : null}
    </CardHeader>
    <CardContent className="px-4 text-sm">{children}</CardContent>
  </Card>
);

const Stands = ({ stands }: { stands: readonly Stand[] }) => (
  <dl className="grid grid-cols-3 gap-x-3 gap-y-1.5 text-xs">
    {stands.map((s, n) => (
      <div key={s.label + n} className="col-span-3 grid grid-cols-subgrid">
        <dt className="text-muted-foreground">{s.label}</dt>
        <dd className={cn('col-span-2 min-w-0', standTone({ tone: s.tone }))}>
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
          <span className="text-muted-foreground text-xs">running</span>
        ) : null}
      </li>
    ))}
  </ol>
);

/** The actions under the title: the button that settles the ticket, then the rest, behind a ⋯ when there are several */
const Actions = ({
  m,
  state,
  now,
  view,
  onPress
}: Pick<Props, 'm' | 'state' | 'now' | 'onPress'> & {
  view: PaneView;
}) => {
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
  return (
    <>
      {primary ? (
        <PressButton
          button={primary}
          primary={row?.emphasis ?? false}
          onPress={onPress}
        />
      ) : null}
      <MoreMenu label={`More actions for ${view.id}`} items={rest} />
      {row?.note ? (
        <p className="text-muted-foreground w-full text-xs" role="status">
          {row.note}
        </p>
      ) : null}
    </>
  );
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
  onDrop
}: Props) => {
  const view = paneOf(m, state, ticket, now, waits);
  const drop = dropCtx(m, state, now, onDrop);
  const { controls } = state;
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
      actions={
        <Actions m={m} state={state} now={now} view={view} onPress={onPress} />
      }
      onClose={onClose}
    >
      {view.known ? (
        <>
          <Section title="Where it stands">
            <Stands stands={view.stands} />
            {view.labels.length ? <Labels labels={view.labels} /> : null}
          </Section>
          {view.findings.length ? (
            <Section title="AI review">
              <FindingsPart
                findings={view.findings}
                can={controls.target !== null}
                dismissing={controls.dismissing}
                notes={controls.dismissNotes}
                onDismiss={onDismiss}
              />
            </Section>
          ) : null}
          {view.gaps.length ? (
            <Section title="Gaps">
              <GapList rows={view.gaps} />
            </Section>
          ) : null}
          {view.candidates.length ? (
            <Section title="Candidates to check">
              <GapList rows={view.candidates} />
            </Section>
          ) : null}
          {view.handoffs.length ? (
            <Section title="Hand-offs">
              <Handoffs
                ticket={ticket}
                items={view.handoffs}
                drop={drop}
                droppable={state.liveHandoffs.has(ticket)}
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
          {view.spend ? (
            <Section title="Spend" aside={view.spend.total}>
              <p className="text-muted-foreground text-xs">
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
            <p className="text-xs leading-normal">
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
            <Button
              type="button"
              variant="link"
              size="sm"
              className="text-muted-foreground h-auto p-0 text-xs"
              onClick={() => onActivity(ticket)}
            >
              Activity for this ticket →
            </Button>
          </Section>
        </>
      ) : (
        <Section title="Where it stands">
          <p className="text-muted-foreground text-xs">
            The desk holds nothing more for this ticket.
          </p>
        </Section>
      )}
    </DetailPane>
  );
};
