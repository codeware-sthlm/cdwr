import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { requireTools } from '../../testing/require-tools';

const PLAN_LIMITS_JQ = fileURLToPath(
  new URL('../../../agent-queue/plan-limits.jq', import.meta.url)
);

requireTools('jq');

// One stream-json line through the real plan-limits.jq, as chat.sh and the probe run it;
// null when it prints nothing
const limitsOf = (line: unknown): unknown => {
  const res = spawnSync('jq', ['-cS', '-f', PLAN_LIMITS_JQ], {
    input: JSON.stringify(line),
    encoding: 'utf8'
  });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(res.stderr);
  return res.stdout.trim() ? JSON.parse(res.stdout) : null;
};

// The probe's line from claude 2.1.309 (COD-1339's comment), ids dropped
const PROBE = {
  type: 'rate_limit_event',
  rate_limit_info: {
    status: 'allowed',
    resetsAt: 1798902000,
    rateLimitType: 'seven_day',
    overageStatus: 'rejected',
    overageDisabledReason: 'org_level_disabled',
    isUsingOverage: false,
    unifiedWindows: { seven_day: { utilization: 0.22, resetsAt: 1798902000 } }
  }
};

describe('plan-limits.jq', () => {
  it('turns the probe line into the status line limits object', () => {
    expect(limitsOf(PROBE)).toEqual({
      seven_day: { used_percentage: 22, resets_at: 1798902000 }
    });
  });

  it('maps both windows, percent to two decimals and the reset floored', () => {
    expect(
      limitsOf({
        type: 'rate_limit_event',
        rate_limit_info: {
          unifiedWindows: {
            five_hour: { utilization: 0.123456, resetsAt: 1798740000.7 },
            seven_day: { utilization: 1, resetsAt: 1798902000 }
          }
        }
      })
    ).toEqual({
      five_hour: { used_percentage: 12.35, resets_at: 1798740000 },
      seven_day: { used_percentage: 100, resets_at: 1798902000 }
    });
  });

  it('carries only the windows the line has, never a carried-over one', () => {
    expect(Object.keys(limitsOf(PROBE) as object)).toEqual(['seven_day']);
  });

  it.each([
    [
      'a rejection without unifiedWindows',
      {
        type: 'rate_limit_event',
        rate_limit_info: {
          status: 'rejected',
          resetsAt: 1,
          rateLimitType: 'seven_day'
        }
      }
    ],
    [
      'a window without a number',
      {
        type: 'rate_limit_event',
        rate_limit_info: {
          unifiedWindows: {
            seven_day: { utilization: null, resetsAt: 1 },
            other: {}
          }
        }
      }
    ]
  ])('gives {} for %s', (_name, line) => {
    expect(limitsOf(line)).toEqual({});
  });

  it('prints nothing for another line', () => {
    expect(limitsOf({ type: 'result', subtype: 'success' })).toBeNull();
  });
});
