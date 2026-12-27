import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { Progress } from '@codeware/shared/ui/shadcn/components/progress';
import { cn } from '@codeware/shared/util/ui';
import { ListChecks } from 'lucide-react';
import { useRef } from 'react';

import type { PhoneProgress, PhoneProgressPr } from '../view/phone';
import type { StatusTone } from '../view/queue';

import { useItemHighlight } from './item-highlight';
import { Loading, Nothing } from './states';
import { StatusBadge } from './status-badge';

// The phone's In progress page: a card per ticket the agent works on, with the steps done, the steps next
// and the checks of its PR.

type Chip = { text: string; tone: StatusTone };

const CI: Record<NonNullable<PhoneProgressPr['ci']>, Chip> = {
  green: { text: 'CI green', tone: 'ok' },
  running: { text: 'CI running', tone: 'info' },
  failing: { text: 'CI failing', tone: 'bad' }
};

const COPILOT: Record<NonNullable<PhoneProgressPr['copilot']>, Chip> = {
  requested: { text: 'Copilot requested', tone: 'info' },
  reviewed: { text: 'Copilot reviewed', tone: 'ok' },
  none: { text: 'Copilot none', tone: 'muted' }
};

const MERGEABLE: Record<NonNullable<PhoneProgressPr['mergeable']>, Chip> = {
  mergeable: { text: 'Mergeable', tone: 'ok' },
  conflicting: { text: 'Conflicting', tone: 'bad' },
  checking: { text: 'Checking', tone: 'muted' }
};

/** The chips of a PR, skipping what the watch does not carry */
export const prChips = (pr: PhoneProgressPr): Chip[] => {
  const chips: (Chip | null)[] = [
    pr.ci === null ? null : CI[pr.ci],
    pr.copilot === null ? null : COPILOT[pr.copilot],
    pr.mergeable === null ? null : MERGEABLE[pr.mergeable],
    pr.threads !== null && pr.threads > 0
      ? { text: `${pr.threads} unresolved`, tone: 'warn' }
      : null
  ];
  return chips.filter((c): c is Chip => c !== null);
};

const ProgressCard = ({ p, lit }: { p: PhoneProgress; lit: boolean }) => (
  <Card
    className={cn(
      'min-w-0 gap-2 px-4 py-3 transition-colors duration-700',
      lit && 'bg-accent ring-2 ring-ring'
    )}
    data-progress={p.ticket}
    data-ticket={p.ticket}
    data-lit={lit ? 'true' : undefined}
  >
    <div className="flex min-w-0 items-baseline gap-2">
      <span className="font-mono text-xs font-semibold">{p.ticket}</span>
      <a
        href={p.url}
        target="_blank"
        rel="noopener noreferrer"
        className="min-w-0 text-sm font-medium wrap-anywhere underline-offset-2 hover:underline"
      >
        {p.title}
      </a>
    </div>
    {p.steps > 0 ? (
      <div className="grid gap-1">
        <span className="text-xs text-muted-foreground">
          Step {Math.min(p.done + 1, p.steps)} of {p.steps}
        </span>
        <Progress
          value={(p.done / p.steps) * 100}
          aria-label={`${p.done} of ${p.steps} steps done`}
        />
      </div>
    ) : null}
    {p.upNext.length ? (
      <div className="grid gap-0.5 text-xs" data-up-next>
        <span className="font-medium">Up next</span>
        {p.upNext.map((s) => (
          <span key={s} className="wrap-anywhere text-muted-foreground">
            {s}
          </span>
        ))}
      </div>
    ) : null}
    <div className="flex flex-wrap items-center gap-1.5 text-xs" data-pr>
      {p.pr === null ? (
        <span className="text-muted-foreground">No PR yet</span>
      ) : (
        <>
          <span className="font-mono font-medium">PR #{p.pr.number}</span>
          {prChips(p.pr).map((c) => (
            <StatusBadge key={c.text} tone={c.tone}>
              {c.text}
            </StatusBadge>
          ))}
        </>
      )}
    </div>
  </Card>
);

/** The In progress page: a card per working ticket; `item` is the ticket a link asked for, scrolled to and lit for a moment */
export const ProgressPage = ({
  progress,
  loaded,
  item = null
}: {
  progress: readonly PhoneProgress[];
  /** The queue has been read */
  loaded: boolean;
  item?: { id: string; seq: number } | null;
}) => {
  const root = useRef<HTMLDivElement>(null);
  const lit = useItemHighlight(root, item, loaded);
  return (
    <div
      ref={root}
      className="flex min-w-0 flex-col gap-3"
      data-testid="progress-page"
    >
      {!loaded ? (
        <Loading />
      ) : progress.length === 0 ? (
        <Nothing title="No ticket in progress" icon={<ListChecks />} />
      ) : (
        progress.map((p) => (
          <ProgressCard key={p.ticket} p={p} lit={lit === p.ticket} />
        ))
      )}
    </div>
  );
};
