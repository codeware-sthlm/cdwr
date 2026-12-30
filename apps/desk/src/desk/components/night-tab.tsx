import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { cn } from '@codeware/shared/util/ui';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';

import { STOCKHOLM } from '../format';
import type { DeskState } from '../state';
import { GROUPS } from '../view/flow';
import { GROUP_NAME, barTitle, spanText } from '../view/flow-page';
import {
  nightBandsOf,
  nightMarks,
  nightPercent,
  nightRows,
  nightWindow
} from '../view/night';

import { Swatch, tint } from './flow-tint';
import { IdLink } from './links';

type Props = {
  state: DeskState;
  now: Date;
  selected: string | null;
  /** Opens the pane of a ticket */
  onSelect: (ticket: string) => void;
};

const Note = ({ children }: { children: ReactNode }) => (
  <p className="px-4 py-6 text-sm text-muted-foreground">{children}</p>
);

/** The clock time of an instant in Stockholm, `21:05` */
const clock = (t: number): string =>
  new Date(t).toLocaleTimeString('sv-SE', {
    timeZone: STOCKHOLM,
    hour: '2-digit',
    minute: '2-digit'
  });

/** What the colours mean, and the night band and the done marker */
const Legend = () => (
  <ul
    className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-3 text-xs text-muted-foreground"
    aria-label="Legend"
  >
    {GROUPS.map((g) => (
      <li key={g} className="flex items-center gap-1.5">
        <Swatch group={g} />
        {GROUP_NAME[g]}
      </li>
    ))}
    <li className="flex items-center gap-1.5">
      <i className="inline-block size-2.5 flex-none rounded-xs bg-muted/60 ring-1 ring-border" />
      night 22–07
    </li>
    <li className="flex items-center gap-1.5">
      <i className="inline-block h-3 w-0.5 flex-none bg-foreground" />
      done
    </li>
  </ul>
);

/** The Night tab: a lane per ticket over the last 12 hours, drawn like the Flow timeline */
export const NightTab = ({ state, now, selected, onSelect }: Props) => {
  const flow = state.data.flow;
  if (!flow)
    return state.errors.has('flow') ? (
      <Note>The flow data couldn&apos;t load from Supabase.</Note>
    ) : (
      <Note>The flow data hasn&apos;t loaded yet.</Note>
    );
  const win = nightWindow(now);
  const rows = nightRows(flow.segments, now);
  const bands = nightBandsOf(now);
  const marks = nightMarks(now);
  const open = (ticket: string) => ({
    onClick: (e: MouseEvent) => {
      // A link in the row goes where it points
      if (!(e.target instanceof Element && e.target.closest('a')))
        onSelect(ticket);
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (
        e.target === e.currentTarget &&
        (e.key === 'Enter' || e.key === ' ')
      ) {
        e.preventDefault();
        onSelect(ticket);
      }
    }
  });
  return (
    <>
      <Card className="gap-0 py-0 ring-border" data-night>
        {rows.length ? (
          <>
            <Legend />
            <div className="flex items-center gap-3 border-t border-border px-4 pt-2">
              <div className="w-20 flex-none" />
              <div className="relative h-4 min-w-0 flex-1" aria-hidden>
                {marks.map((m) => {
                  const x = nightPercent(m.at, win);
                  return (
                    <span
                      key={m.at}
                      className={cn(
                        'absolute font-mono text-xs text-muted-foreground',
                        // A label near an edge stays inside the strip
                        x < 5
                          ? 'translate-x-0'
                          : x > 95
                            ? '-translate-x-full'
                            : '-translate-x-1/2'
                      )}
                      style={{ left: `${x}%` }}
                    >
                      {m.label}
                    </span>
                  );
                })}
              </div>
            </div>
            <ul aria-label="Night" className="pb-2">
              {rows.map((r) => (
                <li
                  key={r.ticket}
                  tabIndex={0}
                  data-ticket={r.ticket}
                  data-state={selected === r.ticket ? 'selected' : undefined}
                  aria-current={selected === r.ticket ? 'true' : undefined}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 px-4 py-1 outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring',
                    selected === r.ticket && 'bg-muted'
                  )}
                  {...open(r.ticket)}
                >
                  <div className="w-20 flex-none">
                    <IdLink id={r.ticket} />
                  </div>
                  <div className="relative h-5 min-w-0 flex-1">
                    {bands.map((b) => (
                      <span
                        key={b.start}
                        className="absolute inset-y-0 bg-muted/60"
                        style={{
                          left: `${nightPercent(b.start, win)}%`,
                          width: `${nightPercent(b.end, win) - nightPercent(b.start, win)}%`
                        }}
                      />
                    ))}
                    {r.bars.map((b) => {
                      const t = barTitle(r.ticket, b, flow.waits);
                      const left = nightPercent(b.start, win);
                      return (
                        <div
                          key={`${b.group}-${b.start}`}
                          className={cn(
                            'absolute inset-y-1 rounded-xs',
                            tint({ group: b.group })
                          )}
                          style={{
                            left: `${left}%`,
                            width: `${nightPercent(b.end, win) - left}%`,
                            minWidth: 2
                          }}
                          title={[t.title, t.detail, spanText(b, b.open, now)]
                            .filter(Boolean)
                            .join('\n')}
                        />
                      );
                    })}
                    {r.done !== null ? (
                      <div
                        className="absolute inset-y-0 w-0.5 bg-foreground"
                        style={{ left: `${nightPercent(r.done, win)}%` }}
                        title={`Done ${clock(r.done)}`}
                      />
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <Note>No tickets moved in the last 12 hours.</Note>
        )}
      </Card>
      <p className="text-xs text-muted-foreground">
        The last 12 hours of the Flow timeline; the shaded stretch is
        22:00–07:00 Stockholm time.
      </p>
    </>
  );
};
