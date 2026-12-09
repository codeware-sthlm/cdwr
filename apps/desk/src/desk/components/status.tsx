import { hhmm, hhmmss } from '../format';
import { ofKind } from '../live';
import type { Model } from '../model';
import type { Connection } from '../state';

// The sidebar footer's live part: the LIVE dot. The rest of the old header is the shell's.

// The connection dot and its label: the tone (live, polling, offline) picks the colours; the phone keeps the short time
const CONN = 'inline-flex items-center gap-2 text-xs text-muted-foreground';
const DOT = 'size-2 flex-none rounded-full';
const LONG = 'long max-md:hidden';
const SHORT = 'short md:hidden';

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
      <span
        className={`conn offline ${CONN}`}
        title="Live updates are down. The desk polls instead, so numbers may lag."
      >
        <i
          className={`dot ${DOT} bg-bad motion-safe:animate-pulse`}
          aria-hidden="true"
        ></i>
        <span>
          <b className="text-bad-text font-normal">Offline</b>
          <span className="at">
            {' · '}
            <span className={LONG}>{longText}</span>
            <span className={SHORT}>since {hhmm(last)}</span>
          </span>
        </span>
      </span>
    );
  }
  return connection.live ? (
    <span
      className={`conn on ${CONN}`}
      title="Linear and the queue push changes as they happen. Focus and Refresh still reload everything."
    >
      <i
        className={`dot ${DOT} bg-ok motion-safe:animate-pulse`}
        aria-hidden="true"
      ></i>
      <span>
        <b className="text-ok-text font-normal">Live</b>
        {at ? <span className="at"> · {hhmm(at)}</span> : null}
      </span>
    </span>
  ) : (
    <span
      className={`conn off ${CONN}`}
      title="Live updates are not connected. The desk reloads every 5 minutes, on focus and on Refresh."
    >
      {/* Not connected: the unknown state, a dashed ring */}
      <i
        className={`dot ${DOT} border-muted-foreground border border-dashed bg-transparent`}
        aria-hidden="true"
      ></i>
      <span>
        <b className="font-normal">Polling</b>
        <span className="at"> · every 5 min</span>
      </span>
    </span>
  );
};
