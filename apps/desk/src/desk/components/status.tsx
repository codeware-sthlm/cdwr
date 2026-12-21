import { cn } from '@codeware/shared/util/ui';
import type { ComponentProps } from 'react';

import { hhmm, hhmmss } from '../format';
import { ofKind } from '../live';
import type { Model } from '../model';
import type { Connection } from '../state';

// The sidebar footer's live part: the LIVE dot. The rest of the old header is the shell's.

// The connection dot and its label: the tone (live, polling, offline) picks the colours; the phone keeps the short time
const Conn = ({ className, ...props }: ComponentProps<'span'>) => (
  <span
    className={cn(
      'inline-flex items-center gap-2 text-xs text-muted-foreground',
      className
    )}
    {...props}
  />
);

const Dot = ({ className, ...props }: ComponentProps<'i'>) => (
  <i
    className={cn('dot size-2 flex-none rounded-full', className)}
    aria-hidden="true"
    {...props}
  ></i>
);

/** The wide screen's time */
const Long = ({ className, ...props }: ComponentProps<'span'>) => (
  <span className={cn('long max-md:hidden', className)} {...props} />
);

/** The phone's short time */
const Short = ({ className, ...props }: ComponentProps<'span'>) => (
  <span className={cn('short md:hidden', className)} {...props} />
);

type ConnectionProps = {
  m: Model;
  connection: Connection;
};

/** The connection: Live, Polling while the channel is not up, Offline once it is down */
export const ConnectionLine = ({ m, connection }: ConnectionProps) => {
  const at = m.pulse?.at ?? connection.upSince;
  const down = ofKind(m.problems, 'connection')[0];
  if (down) {
    const last = m.pulse?.at ?? down.since;
    const longText = m.pulse
      ? `last event ${hhmmss(last)}`
      : `down since ${hhmmss(last)}`;
    return (
      <Conn
        className="conn offline"
        title="Live updates are down. The desk polls instead, so numbers may lag."
      >
        <Dot className="bg-bad motion-safe:animate-pulse" />
        <span>
          <b className="font-normal text-bad-text">Offline</b>
          <span className="at">
            {' · '}
            <Long>{longText}</Long>
            <Short>since {hhmm(last)}</Short>
          </span>
        </span>
      </Conn>
    );
  }
  return connection.live ? (
    <Conn
      className="conn on"
      title="Linear and the queue push changes as they happen. Focus and Refresh still reload everything."
    >
      <Dot className="bg-ok motion-safe:animate-pulse" />
      <span>
        <b className="font-normal text-ok-text">Live</b>
        {at ? <span className="at"> · {hhmm(at)}</span> : null}
      </span>
    </Conn>
  ) : (
    <Conn
      className="conn off"
      title="Live updates are not connected. The desk reloads every 5 minutes, on focus and on Refresh."
    >
      {/* Not connected: the unknown state, a dashed ring */}
      <Dot className="border border-dashed border-muted-foreground bg-transparent" />
      <span>
        <b className="font-normal">Polling</b>
        <span className="at"> · every 5 min</span>
      </span>
    </Conn>
  );
};
