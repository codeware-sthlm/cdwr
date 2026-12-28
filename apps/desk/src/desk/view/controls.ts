import { dayTime } from '../format';
import type { ControlView, ControlsModel } from '../model';
import type { NotifyDial } from '../types';

// What the desk's control buttons share; shown only with a control token, and they send through
// `sendControl`.

/** The ranges the scheduler accepts, and the cap's step */
export const LIMIT_RANGE = { min: 1, max: 20, step: 1 } as const;
export const CAP_RANGE = { min: 0, max: 500, step: 5 } as const;
export const CHAT_CAP_RANGE = { min: 0, max: 500, step: 5 } as const;

/** The monthly chat cap the host applies until the desk sets one, in dollars */
export const CHAT_CAP_DEFAULT = 30;

/** The controls a stepper moves, each with its range */
export const STEP_RANGE = {
  limit: LIMIT_RANGE,
  cap: CAP_RANGE,
  chatCap: CHAT_CAP_RANGE
} as const;

export type StepControl = keyof typeof STEP_RANGE;

/** A control with a command in flight or waiting for the host takes no new one */
export const busy = (view: ControlView): boolean =>
  view.state === 'pending' || view.state === 'sending';

/** What the state says next to its button: empty when idle */
export const statusText = (view: ControlView): string =>
  view.state === 'sending'
    ? 'sending…'
    : view.state === 'pending'
      ? 'pending…'
      : view.state === 'refused'
        ? view.note
        : '';

/** A reported mute as a time that is still ahead of `now`, else null: a mute that has passed reads as none */
export const liveMute = (value: unknown, now: number): number | null => {
  if (typeof value !== 'string') return null;
  const at = Date.parse(value);
  return at > now ? at : null;
};

/** When the dial's mute ends, with the day when it is not today; null without a mute still ahead */
export const muteEndText = (
  dial: NotifyDial | undefined,
  now: Date
): string | null => {
  const at = liveMute(dial?.muteUntil, now.getTime());
  return at === null ? null : dayTime(at, now.getTime());
};

/** The next 08:00 local time after `now` */
export const nextMorning = (now: Date): Date => {
  const at = new Date(now);
  at.setHours(8, 0, 0, 0);
  if (at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1);
  return at;
};

/** The UTC time a Slack mute started at `now` ends: the next 08:00 local */
export const muteUntil = (now: Date): string => nextMorning(now).toISOString();

/** The Mute Slack switch of Settings › Notifications */
export type MuteControl = {
  /** When the mute ends, with the day when it is not today; null while unmuted */
  until: string | null;
  /** Why the switch can't be used now; null when it can */
  blocked: string | null;
  view: ControlView;
  onChange: (on: boolean) => void;
};

/** The mute switch for the controls; null without a control token */
export const muteControl = (
  controls: ControlsModel | null,
  now: Date,
  onChange: (on: boolean) => void
): MuteControl | null => {
  if (!controls) return null;
  const dial = controls.notify.current;
  return {
    until: muteEndText(dial, now),
    blocked: dial ? null : 'The host reports no Slack level yet.',
    view: controls.states.notify,
    onChange
  };
};
