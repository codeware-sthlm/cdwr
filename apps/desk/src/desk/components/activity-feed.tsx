import {
  Avatar,
  AvatarFallback
} from '@codeware/shared/ui/shadcn/components/avatar';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle
} from '@codeware/shared/ui/shadcn/components/empty';
import { cva } from 'class-variance-authority';

import { hhmm } from '../format';
import type { ActivityRow } from '../view/overview';

/** The rows the card shows on a desktop and on a phone */
export const DESKTOP_ACTIVITY = 10;
export const PHONE_ACTIVITY = 4;

const who = cva(
  'size-4 text-[9px] font-semibold md:size-[18px] md:text-[9.5px]',
  {
    variants: {
      who: {
        agent: 'bg-secondary text-secondary-foreground',
        you: 'bg-primary text-primary-foreground'
      }
    }
  }
);

const line = cva(
  'grid grid-cols-[40px_1fr] gap-2.5 border-t px-4 py-2 text-[12.5px] md:grid-cols-[44px_1fr] md:gap-3',
  {
    variants: { late: { true: 'max-md:hidden', false: '' } }
  }
);

type Props = {
  /** Newest first, at most the desktop's rows */
  rows: readonly ActivityRow[];
  /** Whether the feed has arrived */
  loaded: boolean;
  onAll: () => void;
};

/** The card of the latest activity: when, who, which ticket, what */
export const ActivityFeed = ({ rows, loaded, onAll }: Props) => (
  <Card className="gap-0 py-0" aria-label="Activity">
    <div className="flex items-center gap-2.5 px-4 pt-3.5 pb-2.5">
      <h2 className="text-sm font-semibold">Activity</h2>
      <Button
        type="button"
        variant="link"
        size="sm"
        className="text-muted-foreground ml-auto h-auto p-0 text-xs"
        onClick={onAll}
      >
        All →
      </Button>
    </div>
    {rows.length ? (
      rows.map((r, n) => (
        <div
          key={`${r.at}-${n}`}
          className={line({ late: n >= PHONE_ACTIVITY })}
        >
          <time className="text-muted-foreground font-mono">{hhmm(r.at)}</time>
          <span className="truncate">
            <Avatar className="mr-1.5 inline-flex size-4 align-[-4px] md:size-[18px]">
              <AvatarFallback className={who({ who: r.who })}>
                {r.who === 'agent' ? 'A' : 'H'}
              </AvatarFallback>
            </Avatar>
            {r.ticket ? (
              <span className="font-mono font-medium">{r.ticket} </span>
            ) : null}
            {r.text}
          </span>
        </div>
      ))
    ) : (
      <Empty className="border-t py-8">
        <EmptyHeader>
          <EmptyTitle>{loaded ? 'No activity yet' : 'Loading…'}</EmptyTitle>
          {loaded ? (
            <EmptyDescription>
              What the agent and you do shows up here.
            </EmptyDescription>
          ) : null}
        </EmptyHeader>
      </Empty>
    )}
  </Card>
);
