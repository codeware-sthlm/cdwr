import { describe, expect, it, vi } from 'vitest';

import type { ControlsModel } from '../model';

import { muteControl, muteUntil, nextMorning } from './controls';

describe('muteUntil', () => {
  const now = new Date(2026, 10, 22, 21, 30, 15);

  it('ends at the next 08:00 local, in UTC', () => {
    expect(muteUntil(now)).toBe(
      new Date(2026, 10, 23, 8, 0, 0, 0).toISOString()
    );
    expect(muteUntil(now)).toMatch(/Z$/);
  });
});

describe('nextMorning', () => {
  it('is today before 08:00 and tomorrow from 08:00 on', () => {
    expect(nextMorning(new Date(2026, 10, 22, 7, 59))).toEqual(
      new Date(2026, 10, 22, 8, 0)
    );
    expect(nextMorning(new Date(2026, 10, 22, 8, 0))).toEqual(
      new Date(2026, 10, 23, 8, 0)
    );
  });
});

describe('muteControl', () => {
  const now = new Date(2026, 10, 22, 21, 30);
  const controls = (
    notify: ControlsModel['notify'],
    view: ControlsModel['states']['notify'] = { state: 'idle' }
  ) => ({ notify, states: { notify: view } }) as ControlsModel;

  it('is none without a control token', () => {
    expect(muteControl(null, now, vi.fn())).toBeNull();
  });

  it('is unmuted and usable while the host reports a level and no mute', () => {
    const onChange = vi.fn();
    const mute = muteControl(
      controls({ current: { level: 'action' } }),
      now,
      onChange
    );
    expect(mute).toMatchObject({ until: null, blocked: null, onChange });
  });

  it('says when a mute ahead ends', () => {
    const mute = muteControl(
      controls({
        current: {
          level: 'action',
          muteUntil: new Date(2026, 10, 23, 8, 0).toISOString()
        }
      }),
      now,
      vi.fn()
    );
    expect(mute?.until).toMatch(/08:00|8:00/);
  });

  it('is blocked while the host reports no level', () => {
    const mute = muteControl(controls({ current: undefined }), now, vi.fn());
    expect(mute?.blocked).toMatch(/no Slack level/);
  });

  it('carries the notify command state', () => {
    const view = { state: 'pending', kind: 'notify' } as const;
    expect(
      muteControl(controls({ current: { level: 'all' } }, view), now, vi.fn())
        ?.view
    ).toEqual(view);
  });
});
