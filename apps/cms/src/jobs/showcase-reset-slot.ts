/**
 * When the showcases are reset: 03:30 in Stockholm, every night.
 *
 * Payload's schedule cron has no timezone and the machines run in UTC, where
 * 03:30 in Stockholm is 01:30 in summer and 02:30 in winter. So the job is
 * queued at both, and runs only in the one that is 03:xx in Stockholm. The
 * autoRun tick a minute after each is what runs it.
 */
export const SHOWCASE_RESET_SCHEDULE_CRON = '30 1,2 * * *';
export const SHOWCASE_RESET_RUN_CRON = '31 1,2 * * *';

/** The schedule as Sentry reads it, in Stockholm's own time */
export const SHOWCASE_RESET_MONITOR = {
  schedule: { type: 'crontab', value: '30 3 * * *' },
  timezone: 'Europe/Stockholm',
  // The run starts a minute after the slot, plus however long the queue takes
  checkinMargin: 30,
  maxRuntime: 30
} as const;

const stockholmHour = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Stockholm',
  hour: '2-digit',
  hourCycle: 'h23'
});

/** Whether `now` falls in the night's reset slot, the 03:00 hour in Stockholm */
export const isShowcaseResetSlot = (now: Date): boolean =>
  stockholmHour.format(now) === '03';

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
