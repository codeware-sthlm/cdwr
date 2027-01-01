import { realpathSync } from 'fs';
import { createRequire } from 'module';
import { join } from 'path';

import {
  SHOWCASE_RESET_RUN_CRON,
  SHOWCASE_RESET_SCHEDULE_CRON,
  isInShowcaseResetWindow,
  runsShowcaseReset,
  showcaseNightStart
} from './showcase-reset-slot';

// croner is Payload's dependency and not the cms's own, so it resolves from
// where Payload lives. Payload's exports map keeps the spec resolver from finding it
const payloadDir = realpathSync(
  join(__dirname, '../../../../node_modules/payload')
);
// Only what these specs use of it, since the cms has no types for it
const { Cron } = createRequire(join(payloadDir, 'package.json'))('croner') as {
  Cron: new (
    pattern: string,
    options: { timezone: string }
  ) => { nextRuns: (count: number, from: Date) => Array<Date> };
};

describe('isInShowcaseResetWindow and showcaseNightStart', () => {
  it.each([
    // label, instant, in the window, the night's start
    ['winter 01:31, 02:31 in Stockholm', '2026-01-15T01:31:00Z', false, null],
    [
      'winter 02:31, 03:31 in Stockholm',
      '2026-01-15T02:31:00Z',
      true,
      '2026-01-15T02:00:00.000Z'
    ],
    [
      'winter 03:10, 04:10 in Stockholm',
      '2026-01-15T03:10:00Z',
      true,
      '2026-01-15T02:00:00.000Z'
    ],
    [
      'summer 01:31, 03:31 in Stockholm',
      '2026-07-15T01:31:00Z',
      true,
      '2026-07-15T01:00:00.000Z'
    ],
    [
      'summer 02:31, 04:31 in Stockholm',
      '2026-07-15T02:31:00Z',
      true,
      '2026-07-15T01:00:00.000Z'
    ],
    [
      'summer 03:10, 05:10 in Stockholm',
      '2026-07-15T03:10:00Z',
      true,
      '2026-07-15T01:00:00.000Z'
    ],
    [
      'the night clocks go forward, 01:31, 03:31 in Stockholm',
      '2026-03-29T01:31:00Z',
      true,
      '2026-03-29T01:00:00.000Z'
    ],
    [
      'the night clocks go forward, 03:10, 05:10 in Stockholm',
      '2026-03-29T03:10:00Z',
      true,
      '2026-03-29T01:00:00.000Z'
    ],
    [
      'the night clocks go back, 01:31, 02:31 after the switch',
      '2026-10-25T01:31:00Z',
      false,
      null
    ],
    [
      'the night clocks go back, 02:31, 03:31 in Stockholm',
      '2026-10-25T02:31:00Z',
      true,
      '2026-10-25T02:00:00.000Z'
    ],
    [
      'the night clocks go back, 03:10, 04:10 in Stockholm',
      '2026-10-25T03:10:00Z',
      true,
      '2026-10-25T02:00:00.000Z'
    ],
    [
      'winter 02:00:00, the window opens',
      '2026-01-15T02:00:00Z',
      true,
      '2026-01-15T02:00:00.000Z'
    ],
    [
      'winter 04:59:59.500, the last moment',
      '2026-01-15T04:59:59.500Z',
      true,
      '2026-01-15T02:00:00.000Z'
    ],
    ['winter 05:00, 06:00 in Stockholm', '2026-01-15T05:00:00Z', false, null],
    ['summer 04:00, 06:00 in Stockholm', '2026-07-15T04:00:00Z', false, null]
  ])('%s', (_label, instant, inWindow, start) => {
    const now = new Date(instant);
    expect(isInShowcaseResetWindow(now)).toBe(inWindow);
    if (start) {
      expect(showcaseNightStart(now).toISOString()).toBe(start);
    }
  });

  it('holds for 03:10 UTC and for at least one schedule slot every night of the year', () => {
    const day = new Date('2026-01-01T00:00:00Z');
    for (let i = 0; i < 365; i++) {
      const date = new Date(day.getTime() + i * 24 * 60 * 60 * 1000);
      const at = (hour: number, minute: number) => {
        const tick = new Date(date);
        tick.setUTCHours(hour, minute, 0, 0);
        return isInShowcaseResetWindow(tick);
      };
      expect(at(3, 10)).toBe(true);
      expect([at(1, 31), at(2, 31)].filter(Boolean).length).toBeGreaterThan(0);
    }
  });
});

describe('the cron strings', () => {
  const firings = (pattern: string) =>
    new Cron(pattern, { timezone: 'UTC' })
      .nextRuns(4, new Date('2026-01-01T00:00:00Z'))
      .map((date) => date.toISOString().slice(11, 16));

  it('queue the job at 01:30 and 02:30 UTC only', () => {
    expect(firings(SHOWCASE_RESET_SCHEDULE_CRON)).toEqual([
      '01:30',
      '02:30',
      '01:30',
      '02:30'
    ]);
  });

  it('run the queue a minute later, at 01:31 and 02:31 UTC only', () => {
    expect(firings(SHOWCASE_RESET_RUN_CRON)).toEqual([
      '01:31',
      '02:31',
      '01:31',
      '02:31'
    ]);
  });
});

describe('runsShowcaseReset', () => {
  const env = (
    mode: 'host' | 'tenant',
    deploy: 'development' | 'preview' | 'production'
  ) => ({ APP_MODE: { type: mode }, DEPLOY_ENV: deploy });

  it.each([
    ['host', 'production', true],
    ['host', 'preview', true],
    ['host', 'development', false],
    ['tenant', 'production', false]
  ] as const)('%s in %s: %s', (mode, deploy, expected) => {
    expect(runsShowcaseReset(env(mode, deploy))).toBe(expected);
  });
});
