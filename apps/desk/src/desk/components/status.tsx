import { Button } from '@codeware/shared/ui/shadcn/components/button';

import { hhmm, hhmmss } from '../format';
import { ofKind } from '../live';
import type { Model } from '../model';
import type { Connection, SheetId } from '../state';
import { muteEndText } from '../view/controls';

// The sidebar footer's live part: the LIVE dot and the Slack button. The rest of the old header is the shell's.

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
          className={`dot ${DOT} bg-bad motion-safe:animate-blink`}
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
        className={`dot ${DOT} bg-ok motion-safe:animate-beat`}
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

/** The Slack button: the notify level, or the mute that holds it to urgent; nothing without a dial */
export const SlackButton = ({
  m,
  now = new Date(),
  onSheet
}: {
  m: Model;
  now?: Date;
  onSheet: (id: SheetId) => void;
}) => {
  const dial = m.runs?.notify;
  if (!dial) return null;
  const muted = muteEndText(dial, now);
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="slack h-8 justify-start px-2 text-xs"
      data-sheet="notices"
      onClick={() => onSheet('notices')}
    >
      {muted ? `Slack: urgent only until ${muted}` : `Slack: ${dial.level}`}
    </Button>
  );
};
