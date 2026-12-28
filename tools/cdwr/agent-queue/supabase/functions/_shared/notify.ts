// The notification matrix: which notice kinds reach which channel. Web APIs only, like the rest of _shared

/** The notice kinds, `notices.push`: one matrix row each */
export const NOTIFY_EVENTS = [
  'deploy',
  'sentry',
  'run_failed',
  'approval',
  'parked',
  'waiting'
] as const;
export type NotifyEvent = (typeof NOTIFY_EVENTS)[number];

export const NOTIFY_CHANNELS = ['mac', 'phone', 'slack'] as const;
export type NotifyChannel = (typeof NOTIFY_CHANNELS)[number];

/** The channels a desk device holds: Slack has none */
export type DeviceChannel = Exclude<NotifyChannel, 'slack'>;

/** The kinds that ignore the Slack mute */
export const URGENT_EVENTS = [
  'deploy',
  'sentry',
  'run_failed'
] as const satisfies readonly NotifyEvent[];

/** A switch with no stored row. The relay keeps its own copy of the Slack column; a spec pins the two equal */
export const NOTIFY_DEFAULTS = {
  deploy: { mac: false, phone: true, slack: true },
  sentry: { mac: false, phone: true, slack: true },
  run_failed: { mac: false, phone: false, slack: true },
  approval: { mac: false, phone: true, slack: false },
  parked: { mac: false, phone: true, slack: false },
  waiting: { mac: false, phone: false, slack: false }
} as const satisfies Record<NotifyEvent, Record<NotifyChannel, boolean>>;

export const isNotifyEvent = (value: unknown): value is NotifyEvent =>
  typeof value === 'string' &&
  (NOTIFY_EVENTS as readonly string[]).includes(value);

export const isNotifyChannel = (value: unknown): value is NotifyChannel =>
  typeof value === 'string' &&
  (NOTIFY_CHANNELS as readonly string[]).includes(value);

/** A stored switch, as `notify_settings` holds it */
export type NotifySetting = {
  event: string;
  channel: string;
  device: string;
  enabled: boolean;
};

/** Whether the kind reaches the channel on the device (`''` for Slack), from the stored rows or the default */
export const enabledFor = (
  settings: readonly NotifySetting[],
  event: NotifyEvent,
  channel: NotifyChannel,
  device: string
): boolean =>
  settings.find(
    (s) => s.event === event && s.channel === channel && s.device === device
  )?.enabled ?? NOTIFY_DEFAULTS[event][channel];
