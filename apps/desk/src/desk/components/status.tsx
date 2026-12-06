import { Button } from '@codeware/shared/ui/shadcn/components/button';

import { hhmm, hhmmss } from '../format';
import { ofKind } from '../live';
import type { Model } from '../model';
import type { Connection, SheetId } from '../state';
import { muteEndText } from '../view/controls';

// The sidebar footer's live part: the LIVE dot and the Slack button. The rest of the old header is the shell's.

// The LIVE dot and its label: the tone (on, off, offline) picks the colours; the phone keeps the short time
const CONN =
  'inline-flex items-center gap-[7px] font-[family-name:var(--font-mono)] text-[11px] leading-[normal] font-normal';
const DOT = 'size-2 flex-none rounded-[var(--r-pill)]';
const B = 'font-normal tracking-[0.1em]';
const LONG = 'long max-[600px]:hidden';
const SHORT = 'short hidden max-[600px]:inline';

type ConnectionProps = {
  m: Model;
  connection: Connection;
};

/** The connection: LIVE, POLLING while the channel is not up, OFFLINE once it is down */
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
          className={`dot ${DOT} bg-[color:var(--block)] motion-safe:animate-[blink_1s_ease-in-out_infinite]`}
          aria-hidden="true"
        ></i>
        <b className={`${B} text-[color:var(--block)]`}>OFFLINE</b>
        <span className="at text-[color:var(--desk-muted)]">
          <span className={LONG}>{longText}</span>
          <span className={SHORT}>since {hhmm(last)}</span>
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
        className={`dot ${DOT} bg-[color:var(--live)] motion-safe:animate-[beat_2s_ease-in-out_infinite]`}
        aria-hidden="true"
      ></i>
      <b className={`${B} text-[color:var(--live)]`}>LIVE</b>
      {at ? (
        <span className="at">
          <span className={LONG}>realtime · {hhmmss(at)}</span>
          <span className={SHORT}>{hhmm(at)}</span>
        </span>
      ) : null}
    </span>
  ) : (
    <span
      className={`conn off ${CONN}`}
      title="Live updates are not connected. The desk reloads every 5 minutes, on focus and on Refresh."
    >
      {/* Not connected: the unknown state, dashed and striped */}
      <i
        className={`dot ${DOT} bg-transparent bg-[image:var(--unknown)] outline-1 outline-offset-1 outline-[color:var(--faint)] outline-dashed`}
        aria-hidden="true"
      ></i>
      <b className={B}>POLLING</b>
      <span className="at">every 5 min</span>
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
