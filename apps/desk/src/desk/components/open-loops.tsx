import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  ToggleGroup,
  ToggleGroupItem
} from '@codeware/shared/ui/shadcn/components/toggle-group';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { cva } from 'class-variance-authority';
import { useState } from 'react';

import type { SitesTab } from '../state';
import { LOOP_KIND_TEXT, type Loop, type LoopGroup } from '../view/loops';
import type { Press, RowButton } from '../view/needs-buttons';

import { PressButton } from './row-actions';
import { Nothing } from './states';

const GROUPS: readonly LoopGroup[] = ['broken', 'waiting', 'watching'];

const GROUP_TITLE: Record<LoopGroup, string> = {
  broken: 'Broken',
  waiting: 'Waiting on you',
  watching: 'Watching'
};

const GROUP_NOTE: Record<LoopGroup, string> = {
  broken: 'stays open until you act',
  waiting: '',
  watching: 'closes itself, nothing to do'
};

type Filter = 'all' | LoopGroup;

const groupHeader = cva('flex items-baseline gap-2 px-4 pt-3 pb-1 text-xs', {
  variants: {
    group: {
      broken: 'text-bad-text',
      waiting: 'text-foreground',
      watching: 'text-muted-foreground'
    }
  }
});

const rowStyle = cva(
  'relative flex items-center gap-3 border-t px-4 hover:bg-muted/50',
  {
    variants: {
      group: {
        broken: 'py-2.5',
        waiting: 'py-2.5',
        watching: 'py-1.5 text-xs text-muted-foreground'
      }
    }
  }
);

const kindBadge = cva('w-28 shrink-0 justify-start', {
  variants: {
    group: {
      broken: 'border-bad/25 bg-bad/12 text-bad-text',
      waiting: 'border-warn/25 bg-warn/12 text-warn-text',
      watching: 'text-muted-foreground'
    }
  }
});

type Props = {
  loops: readonly Loop[];
  /** The button a loop's row carries, or null for a row that opens its ticket */
  buttonOf: (loop: Loop) => RowButton | null;
  /** The quiet second button beside it: Dismiss next to a refused command's Resend */
  secondaryOf?: (loop: Loop) => RowButton | null;
  now: Date;
  onPress: (press: Press) => void;
  /** Opens the pane of a ticket */
  onTicket: (id: string) => void;
  /** Opens a tab of Sites */
  onSites: (tab: SitesTab) => void;
  /** Goes to the page that lists every loop */
  onAll: () => void;
};

/** The age of a loop, from when it began; empty when the source does not say */
export const ageOf = (since: string | null, now: Date): string => {
  if (since === null) return '';
  const at = Date.parse(since);
  return Number.isNaN(at) ? '' : shortAge((now.getTime() - at) / 6e4);
};

const LoopRow = ({
  loop,
  button,
  secondary,
  now,
  onPress,
  onOpen
}: {
  loop: Loop;
  button: RowButton | null;
  secondary: RowButton | null;
  now: Date;
  onPress: (press: Press) => void;
  onOpen: () => void;
}) => {
  const age = ageOf(loop.since, now);
  return (
    <li
      className={rowStyle({ group: loop.group })}
      data-loop={loop.id}
      data-group={loop.group}
    >
      <Badge variant="muted" className={kindBadge({ group: loop.group })}>
        {LOOP_KIND_TEXT[loop.kind]}
      </Badge>
      {/* The row's link covers the whole row; the command button sits above it */}
      <button
        type="button"
        className="min-w-0 flex-1 truncate rounded-sm text-left text-sm after:absolute after:inset-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onClick={onOpen}
      >
        {loop.ticket ? (
          <span className="font-mono font-semibold">{loop.ticket}</span>
        ) : null}
        {loop.ticket ? ' · ' : ''}
        <span className="text-muted-foreground">{loop.why}</span>
      </button>
      {age ? (
        <span className="font-mono text-xs text-muted-foreground" data-age>
          {age}
        </span>
      ) : null}
      {button ? (
        <div className="relative flex shrink-0 gap-2">
          <PressButton button={button} primary={false} onPress={onPress} />
          {secondary ? (
            <PressButton button={secondary} primary={false} onPress={onPress} />
          ) : null}
        </div>
      ) : null}
      {/* A refused press says why: the primary's note, else the second button's */}
      {button && (button.note ?? secondary?.note) ? (
        <span
          className="max-w-48 truncate text-xs text-muted-foreground"
          data-note
        >
          {button.note ?? secondary?.note}
        </span>
      ) : null}
    </li>
  );
};

/** The card of every loop still open, by group, each row with the one button that moves it */
export const OpenLoops = ({
  loops,
  buttonOf,
  secondaryOf,
  now,
  onPress,
  onTicket,
  onSites,
  onAll
}: Props) => {
  const [chosen, setChosen] = useState<Filter>('all');
  const count = (g: LoopGroup) => loops.filter((l) => l.group === g).length;
  // A chosen group that has emptied shows everything, so the card never stands blank
  const filter = chosen !== 'all' && count(chosen) === 0 ? 'all' : chosen;
  // A ticketless loop opens where it is shown best: a deploy on Deploys, a refused platform command on Sites, a gap on the Loops tab
  const open = (loop: Loop) => {
    if (loop.ticket !== null) return onTicket(loop.ticket);
    if (loop.kind === 'deploy-failed') return onSites('deploys');
    if (loop.kind === 'command-refused') return onSites('sites');
    return onAll();
  };
  return (
    <Card className="gap-0 py-0 ring-border" aria-label="Open loops">
      <div className="flex flex-wrap items-center gap-2.5 px-4 pt-4 pb-3">
        <h2 className="text-sm font-semibold">Open loops</h2>
        <Badge variant="muted">{loops.length}</Badge>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={0}
          aria-label="Filter loops"
          value={filter}
          onValueChange={(v) => {
            // Pressing the active chip again reports an empty value: keep the filter
            if (v === 'all' || GROUPS.some((g) => g === v))
              setChosen(v as Filter);
          }}
        >
          <ToggleGroupItem value="all">All</ToggleGroupItem>
          {GROUPS.map((g) => (
            <ToggleGroupItem key={g} value={g}>
              {GROUP_TITLE[g]} {count(g)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Button
          type="button"
          variant="link"
          size="sm"
          className="ml-auto h-auto p-0 text-xs text-muted-foreground"
          onClick={onAll}
        >
          All loops →
        </Button>
      </div>
      {loops.length === 0 ? (
        <Nothing title="No open loops" className="border-t" />
      ) : (
        GROUPS.filter((g) => filter === 'all' || filter === g).map((g) => {
          const rows = loops.filter((l) => l.group === g);
          if (rows.length === 0) return null;
          return (
            <section key={g} aria-label={GROUP_TITLE[g]} data-group={g}>
              <h3 className={groupHeader({ group: g })}>
                <span className="font-semibold">{GROUP_TITLE[g]}</span>
                {GROUP_NOTE[g] ? <span> · {GROUP_NOTE[g]}</span> : null}
              </h3>
              <ul>
                {rows.map((l) => (
                  <LoopRow
                    key={l.id}
                    loop={l}
                    // A watching row is quiet: no button
                    button={g === 'watching' ? null : buttonOf(l)}
                    secondary={
                      g === 'watching' || !secondaryOf ? null : secondaryOf(l)
                    }
                    now={now}
                    onPress={onPress}
                    onOpen={() => open(l)}
                  />
                ))}
              </ul>
            </section>
          );
        })
      )}
    </Card>
  );
};
