import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card, CardContent } from '@codeware/shared/ui/shadcn/components/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from '@codeware/shared/ui/shadcn/components/collapsible';
import { Input } from '@codeware/shared/ui/shadcn/components/input';
import {
  OWN_TROUBLE,
  type ReviewFinding,
  type ReviewOwn,
  type ReviewOwnItem
} from '@codeware/shared/util/agent-review';
import { cn } from '@codeware/shared/util/ui';
import { ChevronRight } from 'lucide-react';
import { type ComponentProps, type ReactNode, useState } from 'react';

import { dayKey, dayLabel, seenAgo, usd } from '../format';
import type { ReviewRecord } from '../types';
import { NOTE_MAX, findingChip, firstSentence } from '../view/review';

import { IdLink, Inline, TicketButton } from './links';
import { Nothing } from './states';
import { StatusBadge } from './status-badge';

// The review the scheduler's review run wrote: on the tree page as a panel, and its findings as AI chips on the rows and in the ticket pane

/** A line of the review's lists: an id, a title and what follows, wrapping */
const ReviewRow = (props: ComponentProps<'li'>) => (
  <li
    {...props}
    className={cn(
      'flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-sm',
      props.className
    )}
  />
);

/** Small muted text beside a row's title; a paragraph when it stands alone */
const Meta = ({
  as: Tag = 'span',
  children
}: {
  as?: 'p' | 'span';
  children: ReactNode;
}) => <Tag className="text-xs text-muted-foreground">{children}</Tag>;

/** The panel's frame: a bordered card in a labelled region */
const Panel = ({ children }: { children: ReactNode }) => (
  <section aria-label="Review" className="review-panel min-w-0">
    <Card variant="bordered" size="sm">
      <CardContent className="flex min-w-0 flex-col gap-3">
        {children}
      </CardContent>
    </Card>
  </section>
);

/** The Review now button and the note a refusal left; nothing without a control token */
const ReviewNow = ({
  can,
  busy,
  note,
  onReview
}: Pick<PanelProps, 'can' | 'busy' | 'note' | 'onReview'>) =>
  can ? (
    <span className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-review-now
        disabled={busy}
        onClick={onReview}
      >
        {busy ? 'Reviewing…' : 'Review now'}
      </Button>
      {note ? (
        <span className="font-mono text-xs text-muted-foreground">{note}</span>
      ) : null}
    </span>
  ) : null;

const Section = ({
  title,
  children
}: {
  title: string;
  children: ReactNode;
}) => (
  <div className="grid gap-2">
    <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
      {title}
    </h3>
    {children}
  </div>
);

/** What an own action reads as: its kind and result in a few words */
const ownWording = ({
  kind,
  result,
  target,
  ticket
}: ReviewOwnItem): string => {
  // Without a ticket the target already stands first in the row
  const what = target && ticket ? ` ${target}` : '';
  if (kind === 'merge')
    return (
      {
        merged: 'merged',
        'left-queue': 'left the merge queue',
        held: 'held',
        refused: 'could not join the merge queue'
      }[result] ?? `merge ${result}`
    );
  if (kind === 'deploy') return `deploy${what} ${result}`;
  if (kind === 'apply') return `${result}${what}`;
  // The tag already stands first in the row, in place of a ticket
  return `self-deploy ${result.replace('-', ' ')}`;
};

/** What the queue did on its own since the last review, oldest first; nothing when the review did not read it */
const OwnPart = ({ own }: { own: ReviewOwn | null }) => {
  if (!own) return null;
  const since = dayLabel(dayKey(own.since));
  if (!own.items.length)
    return <Meta as="p">Nothing on its own since {since}.</Meta>;
  return (
    <Section title={`On its own since ${since}`}>
      <ul className="grid gap-1.5" data-own>
        {[...own.items]
          .sort((a, b) => a.at.localeCompare(b.at))
          .map((o, n) => {
            const trouble = OWN_TROUBLE.includes(o.result);
            return (
              <ReviewRow
                key={`${o.at}-${n}`}
                data-own-item={trouble ? 'trouble' : ''}
              >
                {o.ticket ? (
                  <IdLink id={o.ticket} />
                ) : o.target ? (
                  <IdLink id={o.target} />
                ) : null}
                <span className={trouble ? 'font-semibold text-warn-text' : ''}>
                  {trouble ? '! ' : ''}
                  {ownWording(o)}
                </span>
                {o.title ? <span>{o.title}</span> : null}
                {o.reason ? <Meta>{o.reason}</Meta> : null}
              </ReviewRow>
            );
          })}
      </ul>
    </Section>
  );
};

type PanelProps = {
  review: ReviewRecord | null;
  now: Date;
  /** Whether the desk holds a control token, which shows the button */
  can: boolean;
  /** The review request is in flight */
  busy: boolean;
  /** Why the last request did not go through */
  note: string | null;
  onReview: () => void;
  onTicket: (id: string) => void;
  /** Whether the whole review shows under its header line */
  open: boolean;
  onOpen: (open: boolean) => void;
};

/** The newest review: a header line with the brief's first sentence and the counts; opened, the brief, what to do in order, stale tickets and suggestions, then when it ran and what it cost */
export const ReviewPanel = ({
  review,
  now,
  can,
  busy,
  note,
  onReview,
  onTicket,
  open,
  onOpen
}: PanelProps) => {
  if (!review)
    return (
      <Panel>
        <Nothing
          title="No review yet."
          action={
            <ReviewNow can={can} busy={busy} note={note} onReview={onReview} />
          }
        />
      </Panel>
    );
  const ran = seenAgo(review.at, now);
  const sizes: [string, number][] = [
    ['Do next', review.actions.length],
    ['Stale', review.stale.length],
    ['Suggestions', review.suggestions.length]
  ];
  const counts = sizes
    .filter(([, n]) => n > 0)
    .map(([what, n]) => `${what} ${n}`);
  const failed =
    review.own?.items.filter((o) => OWN_TROUBLE.includes(o.result)).length ?? 0;
  return (
    <Panel>
      <Collapsible open={open} onOpenChange={onOpen}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              className="min-w-0 flex-1 justify-start"
              data-review-toggle
            >
              <ChevronRight
                className={cn('transition-transform', open && 'rotate-90')}
              />
              <span className="min-w-0 flex-1 truncate text-left font-normal">
                {firstSentence(review.brief)}
              </span>
            </Button>
          </CollapsibleTrigger>
          {failed > 0 ? (
            <span data-review-own-failed>
              <StatusBadge tone="warn">
                {failed === 1
                  ? '1 own action to check'
                  : `${failed} own actions to check`}
              </StatusBadge>
            </span>
          ) : null}
          <span
            data-review-counts
            className="text-xs text-muted-foreground tabular-nums"
          >
            {[...counts, ran].join(' · ')}
          </span>
          <ReviewNow can={can} busy={busy} note={note} onReview={onReview} />
        </div>
        <CollapsibleContent className="flex flex-col gap-3 pt-3">
          <OwnPart own={review.own} />
          <p className="text-sm">{review.brief}</p>
          {review.actions.length ? (
            <Section title="Do next">
              <ol className="grid gap-1.5 pl-5">
                {review.actions.map((a, n) => (
                  <ReviewRow key={`${a.ticket}-${n}`}>
                    <IdLink id={a.ticket} />
                    <TicketButton id={a.ticket} onOpen={onTicket}>
                      {a.action}
                    </TicketButton>
                    <Meta>{a.why}</Meta>
                  </ReviewRow>
                ))}
              </ol>
            </Section>
          ) : null}
          {review.stale.length ? (
            <Section title="Stale">
              <ul className="grid gap-1.5">
                {review.stale.map((s, n) => (
                  <ReviewRow key={`${s.ticket}-${n}`}>
                    <IdLink id={s.ticket} />
                    <span>
                      <Inline text={s.why} />
                    </span>
                  </ReviewRow>
                ))}
              </ul>
            </Section>
          ) : null}
          {review.suggestions.length ? (
            <Section title="Suggestions">
              <ul className="grid gap-1.5">
                {review.suggestions.map((s, n) => (
                  <ReviewRow key={`${s.ticket}-${n}`}>
                    <IdLink id={s.ticket} />
                    <span>
                      <Inline text={s.why} />
                    </span>
                  </ReviewRow>
                ))}
              </ul>
            </Section>
          ) : null}
          <Meta>
            {[
              `reviewed ${ran}`,
              review.cost === null ? null : usd(review.cost, 2),
              review.model
            ]
              .filter(Boolean)
              .join(' · ')}
          </Meta>
        </CollapsibleContent>
      </Collapsible>
    </Panel>
  );
};

/** A finding's AI badge: its kind, in the warn tone when it blocks and muted when it is a note */
export const FindingChip = ({ f }: { f: ReviewFinding }) => (
  <StatusBadge tone={f.severity === 'blocks' ? 'warn' : 'muted'}>
    {findingChip(f).text}
  </StatusBadge>
);

type FindingProps = {
  finding: ReviewFinding;
  can: boolean;
  busy: boolean;
  /** Why the last dismissal did not go through */
  note: string | undefined;
  onDismiss: (finding: string, note: string) => void;
};

/** One finding: kind, fix and evidence, and Dismiss with an optional note */
const Finding = ({ finding, can, busy, note, onDismiss }: FindingProps) => {
  const [text, setText] = useState('');
  return (
    <li className="grid min-w-0 gap-1.5" data-finding={finding.id}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
        <FindingChip f={finding} />
        <span>{finding.fix}</span>
      </div>
      {finding.evidence.length ? (
        <ul className="list-disc pl-5 text-xs text-muted-foreground">
          {finding.evidence.map((e, n) => (
            <li key={n}>
              <Inline text={e} />
            </li>
          ))}
        </ul>
      ) : null}
      {can ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="text"
            className="h-8 min-w-0 flex-1 text-base md:h-7 md:text-xs"
            aria-label={`Note for dismissing ${finding.id}`}
            placeholder="Why (optional)"
            maxLength={NOTE_MAX}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-dismiss={finding.id}
            disabled={busy}
            onClick={() => onDismiss(finding.id, text)}
          >
            Dismiss
          </Button>
          {note ? (
            <span className="text-xs text-muted-foreground">{note}</span>
          ) : null}
        </div>
      ) : null}
    </li>
  );
};

/** The AI findings of a ticket as a list, for the pane's card; nothing without any */
export const FindingsPart = ({
  findings,
  can,
  dismissing,
  notes,
  onDismiss
}: {
  findings: readonly ReviewFinding[];
  can: boolean;
  dismissing: ReadonlySet<string>;
  notes: ReadonlyMap<string, string>;
  onDismiss: (finding: string, note: string) => void;
}) =>
  findings.length ? (
    <ul className="grid gap-3">
      {findings.map((f) => (
        <Finding
          key={f.id}
          finding={f}
          can={can}
          busy={dismissing.has(f.id)}
          note={notes.get(f.id)}
          onDismiss={onDismiss}
        />
      ))}
    </ul>
  ) : null;
