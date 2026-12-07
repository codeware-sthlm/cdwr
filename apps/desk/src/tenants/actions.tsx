import type {
  TenantApp,
  TenantRow
} from '@codeware/shared/util/platform-problems';
import { useState } from 'react';

import {
  type CommandArgs,
  type CommandReply,
  type PlatformCommandKind,
  type PlatformCommandState,
  platformCommandKey
} from '../desk/commands';

import { SlugConfirm, useSend } from './confirm';

// A tenant's actions on its sheet: restart or revert an app, close or open the site. The commands go to the
// host that writes `tenant_state` and the NUC's scheduler applies them; each asks for the tenant's
// slug first. The desk never sends or asks for the gate's password.

/** What the sheet's actions use; `can` is false without a control token */
export type PlatformApi = {
  can: boolean;
  /** The host the commands go to, null when none applies them (`platformHost`) */
  host: string | null;
  /** `platformCommandKey` -> where each command stands */
  commands: ReadonlyMap<string, PlatformCommandState>;
  send: (
    host: string,
    kind: PlatformCommandKind,
    args: CommandArgs
  ) => Promise<CommandReply>;
};

export const NO_HOST_TITLE = 'No host applies platform commands.';

const BUTTON =
  'inline-flex min-h-8 items-center rounded-[10px] border px-3.5 py-0 text-[12px] font-semibold disabled:opacity-50 max-[600px]:min-h-[var(--tap)]';
const BUTTON_QUIET = `${BUTTON} border-[color:var(--line)] bg-transparent text-[color:var(--fg)]`;
const BUTTON_DANGER = `${BUTTON} border-[color:var(--block)] bg-transparent text-[color:var(--block)]`;
const NOTE =
  'font-[family-name:var(--font-mono)] text-[11px] leading-[normal] text-[color:var(--desk-muted)] [overflow-wrap:anywhere]';

/** An app reads as down when its health check failed or none of its machines is started */
export const appDown = (app: TenantApp): boolean =>
  app.health?.ok === false ||
  (app.machines !== null &&
    !app.machines.some((machine) => machine.state === 'started'));

/** The one commit all of an app's machines carry; null without a machine or when they differ */
export const sharedSha = (app: TenantApp): string | null => {
  const shas = new Set((app.machines ?? []).map((machine) => machine.sha));
  const [sha] = shas;
  return shas.size === 1 && typeof sha === 'string' ? sha : null;
};

/** Which gate buttons to show: Open when any app reads gated, Close when one reads open, both when none is known */
export const gateActions = (
  apps: readonly TenantApp[]
): ('open' | 'close')[] => {
  const known = apps.flatMap((app) => (app.gated === null ? [] : [app.gated]));
  if (known.includes(true)) return ['open'];
  return known.length ? ['close'] : ['close', 'open'];
};

export type Item = {
  id: string;
  /** The `platformCommandKey` its state is kept under */
  key: string;
  text: string;
  danger: boolean;
  kind: PlatformCommandKind;
  args: CommandArgs;
  /** What the confirm form says before it asks for the slug */
  explain?: string[];
};

export const ROLLBACK_EXPLAIN = [
  "Redeploys the app's previous release image. It takes 1–3 minutes.",
  'Main still holds the change, so the app shows behind main and the next deploy of the project brings the change back.',
  'Rolling the cms back past a database migration can break it, since the old code then runs on the newer schema.',
  "To undo, re-run the project's newest production deploy."
];

/** The commands of a tenant row, by group: restart a cms, revert a cms or headless, close or open the site */
export const items = (
  row: TenantRow
): { restarts: Item[]; rollbacks: Item[]; gates: Item[] } => {
  const restarts = row.apps
    .filter((app) => app.kind === 'cms')
    .map((app): Item => ({
      id: `restart ${app.app}`,
      key: platformCommandKey('restart', app.app),
      text: `Restart ${app.app}`,
      danger: appDown(app),
      kind: 'restart',
      args: { tenant: row.key, app: app.app, sha: sharedSha(app) }
    }));
  const rollbacks = row.apps
    .filter((app) => app.kind === 'cms' || app.kind === 'headless')
    .map((app): Item => ({
      id: `rollback ${app.app}`,
      key: platformCommandKey('rollback', app.app),
      text: `Revert ${app.app}`,
      danger: false,
      kind: 'rollback',
      args: { tenant: row.key, app: app.app, sha: sharedSha(app) },
      explain: ROLLBACK_EXPLAIN
    }));
  const gates = gateActions(row.apps).map((action): Item => ({
    id: `gate ${action}`,
    key: platformCommandKey('gate', row.key),
    text: action === 'close' ? 'Close site' : 'Open site',
    danger: false,
    kind: 'gate',
    args: { tenant: row.key, action }
  }));
  return { restarts, rollbacks, gates };
};

export const PENDING_NOTE = 'pending: the NUC applies it on its next tick';

/** What a command's state says, else its last send failure; empty when there is nothing to say */
export const commandNote = (
  state: PlatformCommandState | undefined,
  failure: string | undefined
): string =>
  failure ||
  (state?.state === 'refused'
    ? state.note
    : state?.state === 'applied'
      ? 'applied'
      : state?.state === 'pending'
        ? PENDING_NOTE
        : '');

/** Where the gate's password sits in Infisical, one path per cms or headless app */
export const passwordPaths = (
  slug: string,
  apps: readonly { app: string; kind: string }[]
): string[] =>
  apps
    .filter((app) => app.kind === 'cms' || app.kind === 'headless')
    .map((app) => `/tenants/${slug}/apps/${app.kind} SITE_GATE_PASSWORD`);

export const TenantActions = ({
  row,
  api
}: {
  row: TenantRow;
  api: PlatformApi;
}) => {
  const [asking, setAsking] = useState<string | null>(null);
  const { busy, failed, send, clear } = useSend(api);
  const { restarts, rollbacks, gates } = items(row);
  const appItems = [...restarts, ...rollbacks];
  const slug = row.key;

  const pick = (item: Item) => {
    setAsking(item.id);
    clear(item.key);
  };

  const button = (item: Item) => {
    const state = api.commands.get(item.key);
    const sending = busy === item.key || state?.state === 'pending';
    return (
      <button
        key={item.id}
        type="button"
        className={item.danger ? BUTTON_DANGER : BUTTON_QUIET}
        data-platform={item.id}
        disabled={api.host === null || sending}
        title={api.host === null ? NO_HOST_TITLE : undefined}
        onClick={() => pick(item)}
      >
        {sending ? `${item.text}…` : item.text}
      </button>
    );
  };

  const status = (item: Item) => {
    const state = api.commands.get(item.key);
    const text = commandNote(state, failed[item.key]);
    return text ? (
      <span className={NOTE} data-platform-status={item.key}>
        {text}
      </span>
    ) : null;
  };

  const asked = [...appItems, ...gates].find((item) => item.id === asking);
  const gateState = api.commands.get(platformCommandKey('gate', slug));

  return (
    <div className="tn-actions grid gap-2">
      {appItems.length ? (
        <div className="flex flex-wrap items-center gap-2">
          {appItems.map((item) => (
            <span key={item.id} className="flex items-center gap-2">
              {button(item)}
              {status(item)}
            </span>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {gates.map(button)}
        {gates.length ? status(gates[0]) : null}
      </div>
      {asked ? (
        <SlugConfirm
          key={asked.id}
          className="flex flex-wrap items-center gap-2"
          id="tn-confirm"
          slug={slug}
          text={asked.text}
          explain={asked.explain}
          danger={asked.danger}
          onConfirm={() => {
            setAsking(null);
            send(asked.key, asked.kind, asked.args);
          }}
          onCancel={() => setAsking(null)}
        />
      ) : null}
      {gateState?.state === 'applied' && gateState.action === 'close' ? (
        <div className="grid gap-0.5" data-platform-password>
          <span className={NOTE}>The password is in Infisical:</span>
          {passwordPaths(slug, row.apps).map((path) => (
            <span key={path} className={NOTE}>
              {path}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
};
