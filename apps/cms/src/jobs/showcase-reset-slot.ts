/**
 * When the showcases are reset: once a night, between 03:00 and 06:00 in
 * Stockholm, normally at 03:30.
 *
 * Payload's schedule cron has no timezone and the machines run in UTC, where
 * 03:30 in Stockholm is 01:30 in summer and 02:30 in winter. So the job is
 * queued at both, and the autoRun tick a minute after each runs it. A tick
 * missed by a deploy or a restart leaves the job waiting, and the next tick on
 * `host-nightly` (03:10 UTC, still inside the window) runs it instead. The
 * task resets only inside the window, and only when the night's reset has
 * not already run.
 */
export const SHOWCASE_RESET_SCHEDULE_CRON = '30 1,2 * * *';
export const SHOWCASE_RESET_RUN_CRON = '31 1,2 * * *';

const stockholmTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Stockholm',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
});

const WINDOW_START_HOUR = 3;
const WINDOW_END_HOUR = 6;

/** The hour, minute and second on the clock in Stockholm */
const stockholmClock = (now: Date) => {
  const parts = stockholmTime.formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value);
  return { hour: part('hour'), minute: part('minute'), second: part('second') };
};

/** Whether `now` falls in the night's reset window, 03:00 to 06:00 in Stockholm */
export const isInShowcaseResetWindow = (now: Date): boolean => {
  const { hour } = stockholmClock(now);
  return hour >= WINDOW_START_HOUR && hour < WINDOW_END_HOUR;
};

/**
 * 03:00 in Stockholm on the night `now` is in, the start of its reset
 * window. Only meaningful inside the window: the clocks change at 02:00 and
 * 03:00 local time, so no change falls between the start and `now`.
 */
export const showcaseNightStart = (now: Date): Date => {
  const { hour, minute, second } = stockholmClock(now);
  const sinceStart = ((hour - WINDOW_START_HOUR) * 60 + minute) * 60 + second;
  return new Date(now.getTime() - now.getMilliseconds() - sinceStart * 1000);
};

/**
 * Whether a deployment resets the showcases: the host, in production or
 * preview. A tenant app never does, and development is reset by hand.
 */
export const runsShowcaseReset = (env: {
  APP_MODE: { type: 'host' | 'tenant' };
  DEPLOY_ENV: 'development' | 'preview' | 'production';
}): boolean =>
  env.APP_MODE.type === 'host' &&
  (env.DEPLOY_ENV === 'production' || env.DEPLOY_ENV === 'preview');
