import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { cva } from 'class-variance-authority';

import { NONE } from '../format';
import type { FlightStage, FlowTarget } from '../view/overview-flow';

import { Loading } from './states';

const cell = cva(
  'h-auto w-full flex-col items-start justify-start gap-1 rounded-none px-4 py-3 whitespace-normal',
  {
    variants: { warn: { true: 'bg-warn-soft', false: 'bg-card' } }
  }
);

const count = cva('font-mono text-lg leading-none font-semibold', {
  variants: { warn: { true: 'text-warn-text', false: '' } }
});

type Props = {
  /** The stages in order; null while the queue is not loaded */
  stages: readonly FlightStage[] | null;
  onOpen: (target: FlowTarget) => void;
  /** Goes to the Queue */
  onAll: () => void;
};

/** The ticket ids of a stage, with how many more there are */
const idsOf = (s: FlightStage): string =>
  [...s.ids, ...(s.more > 0 ? [`+${s.more}`] : [])].join(' ');

/** The card of the stages a ticket passes from ready to done today, each opening where its tickets are */
export const InFlight = ({ stages, onOpen, onAll }: Props) => (
  <Card className="gap-0 py-0 ring-border" aria-label="In flight">
    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 px-4 pt-4 pb-3">
      <h2 className="text-sm font-semibold">In flight</h2>
      <span className="text-xs text-muted-foreground">
        from ready to done today
      </span>
      <Button
        type="button"
        variant="link"
        size="sm"
        className="ml-auto h-auto p-0 text-xs text-muted-foreground"
        onClick={onAll}
      >
        Queue →
      </Button>
    </div>
    {stages === null ? (
      <Loading className="border-t" />
    ) : (
      <ol className="grid grid-cols-2 gap-px border-t bg-border sm:grid-cols-4 xl:grid-cols-8">
        {stages.map((s) => (
          <li key={s.stage} className="contents">
            <Button
              type="button"
              variant="ghost"
              className={cell({ warn: s.warn })}
              data-stage={s.stage}
              data-warn={s.warn}
              onClick={() => onOpen(s.link)}
            >
              <span className="text-xs font-normal text-muted-foreground">
                {s.title}
              </span>
              <span className={count({ warn: s.warn })}>
                {s.count === null ? NONE : s.count}
              </span>
              <span className="w-full truncate font-mono text-xs font-normal text-muted-foreground">
                {idsOf(s)}
              </span>
              {s.warn && s.oldestMs !== null ? (
                <span className="text-xs font-normal text-warn-text">
                  oldest {shortAge(s.oldestMs / 6e4)}
                </span>
              ) : null}
            </Button>
          </li>
        ))}
      </ol>
    )}
  </Card>
);
