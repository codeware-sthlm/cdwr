import {
  NOTIFY_DEFAULTS,
  NOTIFY_EVENTS,
  URGENT_EVENTS,
  enabledFor,
  isNotifyChannel,
  isNotifyEvent
} from './notify';

describe('enabledFor', () => {
  it('takes the default without a stored row', () => {
    expect(enabledFor([], 'deploy', 'phone', 'p')).toBe(true);
    expect(enabledFor([], 'waiting', 'phone', 'p')).toBe(false);
    expect(enabledFor([], 'run_failed', 'slack', '')).toBe(true);
  });

  it('lets a stored row win, on or off', () => {
    const stored = [
      { event: 'deploy', channel: 'phone', device: 'p', enabled: false },
      { event: 'waiting', channel: 'phone', device: 'p', enabled: true }
    ];
    expect(enabledFor(stored, 'deploy', 'phone', 'p')).toBe(false);
    expect(enabledFor(stored, 'waiting', 'phone', 'p')).toBe(true);
  });

  it('matches the channel and the device exactly', () => {
    const stored = [
      { event: 'deploy', channel: 'phone', device: 'p', enabled: false }
    ];
    expect(enabledFor(stored, 'deploy', 'phone', 'other')).toBe(true);
    expect(enabledFor(stored, 'deploy', 'mac', 'p')).toBe(
      NOTIFY_DEFAULTS.deploy.mac
    );
  });
});

describe('the closed lists', () => {
  it('knows its events and channels', () => {
    expect(isNotifyEvent('parked')).toBe(true);
    expect(isNotifyEvent('nope')).toBe(false);
    expect(isNotifyEvent(1)).toBe(false);
    expect(isNotifyChannel('slack')).toBe(true);
    expect(isNotifyChannel('fax')).toBe(false);
  });

  it('keeps the urgent events inside the events, on in Slack by default', () => {
    for (const event of URGENT_EVENTS) {
      expect(NOTIFY_EVENTS).toContain(event);
      expect(NOTIFY_DEFAULTS[event].slack).toBe(true);
    }
  });
});
