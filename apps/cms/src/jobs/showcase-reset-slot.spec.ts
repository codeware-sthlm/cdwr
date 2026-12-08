import { realpathSync } from 'fs';
import { createRequire } from 'module';
import { join } from 'path';

import {
  SHOWCASE_RESET_RUN_CRON,
  SHOWCASE_RESET_SCHEDULE_CRON,
  isShowcaseResetSlot,
  runsShowcaseReset
} from './showcase-reset-slot';

// croner is Payload's dependency and not the cms's own, so it resolves from
// where Payload lives. Payload's exports map keeps jest's resolver from finding it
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

describe('isShowcaseResetSlot', () => {
  it.each([
    ['winter, 03:31 in Stockholm', '2026-01-15T02:31:00Z', true],
    ['winter, 02:31 in Stockholm', '2026-01-15T01:31:00Z', false],
    ['summer, 03:31 in Stockholm', '2026-07-15T01:31:00Z', true],
    ['summer, 04:31 in Stockholm', '2026-07-15T02:31:00Z', false],
    ['the night clocks go forward, 03:31', '2026-03-29T01:31:00Z', true],
    ['the night clocks go forward, 04:31', '2026-03-29T02:31:00Z', false],
    [
      'the night clocks go back, 02:31 after the switch',
      '2026-10-25T01:31:00Z',
      false
    ],
    ['the night clocks go back, 03:31', '2026-10-25T02:31:00Z', true]
  ])('%s', (_label, instant, expected) => {
    expect(isShowcaseResetSlot(new Date(instant))).toBe(expected);
  });

  it('holds for exactly one of the two schedule slots every night of the year', () => {
    const day = new Date('2026-01-01T00:00:00Z');
    for (let i = 0; i < 365; i++) {
      const date = new Date(day.getTime() + i * 24 * 60 * 60 * 1000);
      const at = (hour: number) => {
        const slot = new Date(date);
        slot.setUTCHours(hour, 31, 0, 0);
        return isShowcaseResetSlot(slot);
      };
      expect([at(1), at(2)].filter(Boolean)).toHaveLength(1);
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
