import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Switch } from '@codeware/shared/ui/shadcn/components/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import { useEffect, useState } from 'react';

import { platform } from '../../platform';
import {
  type NotifyAs,
  type NotifyChange,
  type NotifySettings,
  type PushSupport,
  isSubscribed,
  loadNotifySettings,
  pushSupport,
  saveNotifySetting,
  subscribe
} from '../../push';
import type { Settings } from '../../settings';
import { TOUCH } from '../device';
import { macNotifier } from '../mac-notices';
import {
  type DeviceChannel,
  NOTIFY_CHANNELS,
  NOTIFY_EVENTS,
  type NotifyChannel,
  type NotifyEvent,
  URGENT_EVENTS
} from '../notify-events';
import { type MuteControl, busy } from '../view/controls';

import { ControlStatus } from './controls';
import { SettingLine, SettingRow, SettingTitle } from './setting-row';

type Target = Pick<Settings, 'supabaseUrl' | 'controlToken'>;

/** What the tab does with the browser and the desk-push function; replaced in a test */
export type NotifyApi = {
  support: () => PushSupport;
  isSubscribed: () => Promise<boolean>;
  subscribe: (target: Target) => Promise<void>;
  load: (target: Target, as: NotifyAs | undefined) => Promise<NotifySettings>;
  save: (target: Target, change: NotifyChange) => Promise<void>;
  /** Whether macOS lets the desk notify, asking once when it hasn't been asked */
  macPermission: () => Promise<boolean>;
};

export const NOTIFY_API: NotifyApi = {
  support: () => pushSupport(),
  isSubscribed: () => isSubscribed(),
  subscribe: (target) => subscribe(target),
  load: (target, as) => loadNotifySettings(target, as),
  // The Mac desk reads its switches again, so a change shows without waiting for focus
  save: async (target, change) => {
    await saveNotifySetting(target, change);
    macNotifier.reload();
  },
  macPermission: async () =>
    (await platform.notifier.permission()) || platform.notifier.request()
};

export const MAC_REFUSED =
  'macOS refused notifications: allow the desk in System Settings › Notifications.';

const LABEL: Record<NotifyEvent, string> = {
  deploy: 'Failed production deploy',
  sentry: 'New production Sentry issue',
  run_failed: 'Failed run or session',
  approval: 'PR needs your approval',
  parked: 'Ticket parked on you',
  waiting: 'Gap, idea or devlog draft'
};

const COLUMN: Record<NotifyChannel, string> = {
  mac: 'Mac',
  phone: 'Phone',
  slack: 'Slack'
};

const NO_DEVICE: Record<DeviceChannel, string> = {
  mac: 'Open the Mac desk once to switch the Mac column.',
  phone: 'Open Settings on the phone once to switch the Phone column.'
};

const isUrgent = (event: NotifyEvent): boolean =>
  URGENT_EVENTS.some((urgent) => urgent === event);

/** Why the phone can't take pushes for good, or null when it can */
export const pushHint = (support: PushSupport): string | null =>
  support === 'ios-home-screen'
    ? 'Add the desk to your Home Screen to get pushes on this phone (iOS 16.4+).'
    : support === 'unsupported'
      ? "This browser can't receive pushes."
      : null;

const isDevice = (channel: NotifyChannel): channel is DeviceChannel =>
  channel !== 'slack';

const cellKey = (event: NotifyEvent, channel: NotifyChannel): string =>
  `${event}:${channel}`;

/** The notification matrix: which kind reaches the Mac, the phone and Slack, and the Slack mute */
export const NotificationsTab = ({
  current,
  mute,
  api = NOTIFY_API
}: {
  current: Settings | null;
  mute: MuteControl | null;
  api?: NotifyApi;
}) => {
  const support = api.support();
  // The Tauri app is the Mac and a touch screen the phone; a desktop browser registers nothing
  const as: NotifyAs | undefined =
    support === 'tauri'
      ? 'mac'
      : typeof window.matchMedia === 'function' &&
          window.matchMedia(TOUCH).matches
        ? 'phone'
        : undefined;
  const target: Target | null =
    current?.supabaseUrl && current.controlToken
      ? {
          supabaseUrl: current.supabaseUrl,
          controlToken: current.controlToken
        }
      : null;
  const [settings, setSettings] = useState<NotifySettings | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [subscribing, setSubscribing] = useState(false);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState('');
  // The mute just sent, shown until the host reports it or the command is refused
  const [draft, setDraft] = useState<boolean | null>(null);
  const reportedMute = mute?.until != null;
  const refused = mute?.view.state === 'refused';
  useEffect(() => {
    if (draft !== null && (refused || draft === reportedMute)) setDraft(null);
  }, [draft, refused, reportedMute]);
  const muted = draft !== null && !refused ? draft : reportedMute;

  const url = target?.supabaseUrl;
  const token = target?.controlToken;
  useEffect(() => {
    if (!url || !token) return;
    let live = true;
    api
      .load({ supabaseUrl: url, controlToken: token }, as)
      .then((loaded) => live && setSettings(loaded))
      .catch(
        (e: unknown) =>
          live && setError(e instanceof Error ? e.message : 'Request failed.')
      );
    return () => {
      live = false;
    };
  }, [api, as, url, token]);

  useEffect(() => {
    if (support !== 'ok') return;
    let live = true;
    void api.isSubscribed().then((v) => live && setSubscribed(v));
    return () => {
      live = false;
    };
  }, [api, support]);

  const setCell = (
    event: NotifyEvent,
    channel: NotifyChannel,
    enabled: boolean
  ) =>
    setSettings(
      (s) =>
        s && {
          ...s,
          matrix: {
            ...s.matrix,
            [event]: { ...s.matrix[event], [channel]: enabled }
          }
        }
    );

  const flip = (event: NotifyEvent, channel: NotifyChannel, next: boolean) => {
    if (!target || !settings) return;
    const key = cellKey(event, channel);
    const before = settings.matrix[event][channel];
    setError('');
    setCell(event, channel, next);
    setPending((p) => new Set(p).add(key));
    void (async () => {
      try {
        // This phone's own column needs a subscription first; the permission asks from this tap
        if (
          next &&
          channel === 'phone' &&
          as === 'phone' &&
          support === 'ok' &&
          !subscribed
        ) {
          await api.subscribe(target);
          setSubscribed(true);
        }
        // The Mac desk asks macOS from this tap, never at launch; refused, nothing is saved
        if (
          next &&
          channel === 'mac' &&
          support === 'tauri' &&
          !(await api.macPermission())
        )
          throw new Error(MAC_REFUSED);
        await api.save(target, { event, channel, enabled: next });
      } catch (e) {
        setCell(event, channel, before);
        setError(e instanceof Error ? e.message : 'The request failed.');
      } finally {
        setPending((p) => {
          const rest = new Set(p);
          rest.delete(key);
          return rest;
        });
      }
    })();
  };

  const unpushable = pushHint(support);
  const hint = target
    ? unpushable
    : 'Needs the desk control token, saved on the Connection tab.';
  // Any desk sets every column; only this phone's own subscription needs a pushable browser
  const columnOff = (channel: NotifyChannel): boolean =>
    !settings || (isDevice(channel) && settings.devices[channel].length === 0);
  // A Phone column that is already on doesn't subscribe this phone, so it gets its own button
  const unsubscribed =
    target !== null && as === 'phone' && support === 'ok' && !subscribed;
  const subscribeHere = () => {
    if (!target) return;
    setError('');
    setSubscribing(true);
    api
      .subscribe(target)
      .then(() => setSubscribed(true))
      .catch((e: unknown) =>
        setError(e instanceof Error ? e.message : 'The request failed.')
      )
      .finally(() => setSubscribing(false));
  };
  const empty = settings
    ? NOTIFY_CHANNELS.filter(isDevice).filter(
        (channel) => settings.devices[channel].length === 0
      )
    : [];
  const muteOff = mute === null || mute.blocked !== null || busy(mute.view);

  return (
    <div className="flex flex-col gap-4" data-testid="notifications">
      <p className="text-sm text-muted-foreground">
        Which kind of notice reaches which desk and Slack. A column is the same
        on every desk of that channel.
      </p>
      <Table label="Notifications">
        <TableHeader>
          <TableRow>
            <TableHead>Notice</TableHead>
            {NOTIFY_CHANNELS.map((channel) => (
              <TableHead key={channel} className="w-14 px-1 text-center">
                {COLUMN[channel]}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {NOTIFY_EVENTS.map((event) => (
            <TableRow key={event} data-event={event}>
              <TableCell className="px-1 whitespace-normal">
                <span className="flex flex-col items-start gap-1">
                  {LABEL[event]}
                  {isUrgent(event) ? (
                    <Badge variant="warning" data-urgent>
                      urgent
                    </Badge>
                  ) : null}
                </span>
              </TableCell>
              {NOTIFY_CHANNELS.map((channel) => (
                <TableCell key={channel} className="px-1 text-center">
                  <Switch
                    size="sm"
                    aria-label={`${LABEL[event]}, ${COLUMN[channel]}`}
                    checked={settings?.matrix[event][channel] ?? false}
                    disabled={
                      !target ||
                      columnOff(channel) ||
                      pending.has(cellKey(event, channel))
                    }
                    onCheckedChange={(next) => flip(event, channel, next)}
                  />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      {unsubscribed ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-muted-foreground">
            This phone isn&apos;t subscribed, so the Phone column doesn&apos;t
            reach it yet.
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={subscribing}
            onClick={subscribeHere}
          >
            Get pushes here
          </Button>
        </div>
      ) : null}
      {empty.map((channel) => (
        <p key={channel} className="text-sm text-muted-foreground">
          {NO_DEVICE[channel]}
        </p>
      ))}
      {error ? (
        <p role="alert" className="text-sm text-bad-text">
          {error}
        </p>
      ) : null}
      <SettingRow
        data-testid="mute-slack"
        aside={
          <Switch
            aria-label="Mute Slack"
            checked={muted}
            disabled={muteOff}
            onCheckedChange={(on) => {
              setDraft(on);
              mute?.onChange(on);
            }}
          />
        }
      >
        <SettingTitle>Mute Slack</SettingTitle>
        <SettingLine>
          {mute === null
            ? 'Needs the desk control token.'
            : mute.blocked
              ? mute.blocked
              : mute.until
                ? `Muted until ${mute.until}.`
                : 'Off. On mutes Slack until 08:00.'}
        </SettingLine>
        <SettingLine>
          Urgent notices still post to Slack while it is muted.
        </SettingLine>
        {mute ? <ControlStatus view={mute.view} /> : null}
      </SettingRow>
    </div>
  );
};
