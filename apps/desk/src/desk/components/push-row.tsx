import { Switch } from '@codeware/shared/ui/shadcn/components/switch';
import { useEffect, useState } from 'react';

import {
  type PushSupport,
  isSubscribed,
  pushSupport,
  subscribe,
  unsubscribe
} from '../../push';
import type { Settings } from '../../settings';

import { SettingLine, SettingRow, SettingTitle } from './setting-row';

/** What the row does with the browser; replaced in a test */
export type PushApi = {
  support: () => PushSupport;
  isSubscribed: () => Promise<boolean>;
  subscribe: (
    target: Pick<Settings, 'supabaseUrl' | 'controlToken'>
  ) => Promise<void>;
  unsubscribe: (
    target: Pick<Settings, 'supabaseUrl' | 'controlToken'>
  ) => Promise<void>;
};

export const PUSH_API: PushApi = {
  support: () => pushSupport(),
  isSubscribed: () => isSubscribed(),
  subscribe: (target) => subscribe(target),
  unsubscribe: (target) => unsubscribe(target)
};

/** Why the switch is off for good, or null when it can be used */
export const pushHint = (
  support: PushSupport,
  hasToken: boolean
): string | null =>
  support === 'ios-home-screen'
    ? 'Add the desk to your Home Screen to get pushes (iOS 16.4+).'
    : support === 'unsupported'
      ? "This browser can't receive pushes."
      : !hasToken
        ? 'Needs the desk control token above, saved, to register this phone.'
        : null;

/** The "Push to this phone" switch of the settings form; no row in the Tauri app */
export const PushRow = ({
  current,
  api = PUSH_API
}: {
  current: Settings | null;
  api?: PushApi;
}) => {
  const support = api.support();
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (support !== 'ok') return;
    let live = true;
    void api.isSubscribed().then((v) => live && setOn(v));
    return () => {
      live = false;
    };
  }, [api, support]);

  if (support === 'tauri') return null;

  const hasToken = Boolean(current?.supabaseUrl && current.controlToken);
  const hint = pushHint(support, hasToken);

  const toggle = (next: boolean) => {
    if (!current || busy) return;
    setBusy(true);
    setError('');
    const target = {
      supabaseUrl: current.supabaseUrl,
      controlToken: current.controlToken
    };
    void (next ? api.subscribe(target) : api.unsubscribe(target))
      .then(() => setOn(next))
      .catch((e: unknown) =>
        setError(e instanceof Error ? e.message : 'The request failed.')
      )
      .finally(() => setBusy(false));
  };

  return (
    <SettingRow
      data-testid="push-row"
      aside={
        <Switch
          aria-label="Push to this phone"
          checked={on}
          disabled={hint !== null || busy}
          onCheckedChange={toggle}
        />
      }
    >
      <SettingTitle>Push to this phone</SettingTitle>
      <SettingLine>
        Failed deploys, new Sentry issues, approvals and tickets waiting on you.
      </SettingLine>
      {hint ? <SettingLine>{hint}</SettingLine> : null}
      {error ? (
        <SettingLine role="alert" className="text-bad-text">
          {error}
        </SettingLine>
      ) : null}
    </SettingRow>
  );
};
