import {
  MAIL_DAY_WARN_SHARE,
  type TenantDb,
  type TenantMail,
  type TenantRow,
  mailFailing
} from '@codeware/shared/util/platform-problems';

import { NONE as NONE_TEXT, ageText } from '../desk/format';

import { certPending, certReady, connectionsWarnAt, isBehind } from './status';

// The one-line summaries of a tenant row, as the page's columns and compact line show them

export type Tone = 'ok' | 'wait' | 'bad' | 'muted';

export type Cell = { text: string; tone: Tone };

const NONE: Cell = { text: NONE_TEXT, tone: 'muted' };

/** An app of one kind: its health, or a dash when the tenant has none of it */
export const appCell = (row: TenantRow, kind: 'cms' | 'headless'): Cell => {
  const apps = row.apps.filter((a) => a.kind === kind);
  if (!apps.length) return NONE;
  if (apps.some((a) => a.health?.ok === false))
    return { text: 'down', tone: 'bad' };
  if (apps.every((a) => a.health?.ok === true))
    return { text: 'ok', tone: 'ok' };
  return { text: 'unknown', tone: 'muted' };
};

/**
 * Whether the machines run the newest release: `behind` when the NUC found an app with a machine
 * whose commit does not hold the newest release tag, `current` when it found none or the commit is
 * main's; else their commit, short
 */
export const versionCell = (row: TenantRow, main: string | null): Cell => {
  const shas = row.apps.flatMap((a) =>
    (a.machines ?? []).flatMap((m) => (m.sha ? [m.sha] : []))
  );
  if (!shas.length) return NONE;
  if (row.apps.some((a) => a.behind === true))
    return { text: 'behind', tone: 'wait' };
  const known = row.apps.filter((a) => a.machines?.some((m) => m.sha));
  if (
    known.every((a) => a.behind === false) ||
    (main !== null && !shas.some((s) => isBehind(s, main)))
  )
    return { text: 'current', tone: 'ok' };
  return { text: shas[0].slice(0, 7), tone: 'muted' };
};

/** Every health check of the tenant's apps */
export const healthCell = (row: TenantRow): Cell => {
  const checks = row.apps.flatMap((a) => (a.health ? [a.health] : []));
  if (!checks.length) return NONE;
  const failing = checks.filter((h) => !h.ok).length;
  return failing
    ? { text: `${failing} failing`, tone: 'bad' }
    : { text: 'ok', tone: 'ok' };
};

/** The certificates of the tenant's domains */
export const certCell = (row: TenantRow): Cell => {
  if (!row.domains.length) return NONE;
  const pending = row.domains.filter((d) => certPending(d.certificate)).length;
  if (pending) return { text: `${pending} not ready`, tone: 'wait' };
  return row.domains.every((d) => certReady(d.certificate))
    ? { text: 'ready', tone: 'ok' }
    : { text: 'unknown', tone: 'muted' };
};

/** The database's connections: the shared row's client connections against the usable limit (its total sessions before they were read), a tenant's own by its apps' names where the database tells them apart */
export const sessionsCell = (row: TenantRow, db: TenantDb | null): Cell => {
  if (row.db) {
    const { connections, limit } = row.db;
    if (connections === null || limit === null || limit <= 0)
      return { text: String(row.db.sessions), tone: 'muted' };
    return {
      text: `${connections} of ${limit}`,
      tone:
        connections >= limit
          ? 'bad'
          : connections >= connectionsWarnAt(limit)
            ? 'wait'
            : 'ok'
    };
  }
  const own = row.apps.flatMap((a) =>
    db && a.app in db.byApplication ? [db.byApplication[a.app]] : []
  );
  return own.length
    ? { text: String(own.reduce((a, b) => a + b, 0)), tone: 'muted' }
    : NONE;
};

/** How many deploy switches are on, and how many are not */
export const switchesCell = (row: TenantRow): Cell => {
  if (!row.switches.length) return NONE;
  const on = row.switches.filter((s) => s.flag === 'on').length;
  const off = row.switches.length - on;
  return {
    text: off ? `${on} on · ${off} off` : `${on} on`,
    tone: on ? 'ok' : 'muted'
  };
};

/** A tenant's sender as the desk says it: `default sender`, or its own address; null when the row records none */
const senderText = (mail: TenantMail): string | null =>
  mail.sender === null
    ? null
    : mail.sender.kind === 'default'
      ? 'default sender'
      : (mail.sender.address ?? 'own sender');

/** How long ago an ISO time was; null when it is absent or does not parse */
const since = (iso: string | null, now: Date): string | null =>
  iso !== null && Number.isFinite(Date.parse(iso))
    ? ageText((now.getTime() - Date.parse(iso)) / 6e4)
    : null;

/** The app's mail and the tenant's sender, or the shared row's day count: enabled, the last delivery, today's failures */
/** The app's failed sends of today (UTC); a count from an earlier day is stale until the app sends again */
const failedToday = (
  app: { day: string | null; failedDay: number },
  now: Date
): number => (app.day === now.toISOString().slice(0, 10) ? app.failedDay : 0);

export const mailCell = (mail: TenantMail | null, now: Date): Cell => {
  if (mail === null) return NONE;
  const { app } = mail;
  const day =
    mail.dayTotal !== null && mail.dayLimit !== null
      ? `${mail.dayTotal} / ${mail.dayLimit} today`
      : null;
  const near =
    mail.dayTotal !== null &&
    mail.dayLimit !== null &&
    mail.dayLimit > 0 &&
    mail.dayTotal >= mail.dayLimit * MAIL_DAY_WARN_SHARE;
  const parts: string[] = [];
  if (app === null) parts.push('no app');
  else if (!app.enabled) parts.push('disabled');
  else {
    const last = since(app.lastSuccessAt, now);
    parts.push(last ? `sent ${last}` : 'no send yet');
    const failed = failedToday(app, now);
    if (failed > 0) parts.push(`${failed} failed`);
  }
  const sender = senderText(mail);
  if (sender) parts.push(sender);
  if (day) parts.push(day);
  return {
    text: parts.join(' · '),
    tone:
      app && mailFailing(app)
        ? 'bad'
        : near || (app && (!app.enabled || failedToday(app, now) > 0))
          ? 'wait'
          : app
            ? 'ok'
            : 'muted'
  };
};

/** The pane's mail facts: the app's state, its relay, the sender and, on the shared row, today's sends */
export const mailFacts = (
  mail: TenantMail | null,
  now: Date
): { label: string; value: string }[] => {
  if (mail === null) return [];
  const { app } = mail;
  const facts: { label: string; value: string }[] = [];
  if (app) {
    const last = since(app.lastSuccessAt, now);
    const failed = since(app.lastFailureAt, now);
    facts.push({
      label: 'Mail',
      value: [
        app.enabled ? 'enabled' : 'disabled',
        last ? `last sent ${last}` : 'no send yet',
        failedToday(app, now) > 0
          ? `${failedToday(app, now)} failed today`
          : null,
        failed
          ? `last failure ${failed}${app.lastFailureCode ? ` (${app.lastFailureCode})` : ''}`
          : null
      ]
        .filter(Boolean)
        .join(' · ')
    });
    if (app.relayHost)
      facts.push({
        label: 'Mail relay',
        value: app.relayPort
          ? `${app.relayHost}:${app.relayPort}`
          : app.relayHost
      });
  }
  const sender = senderText(mail);
  if (sender) facts.push({ label: 'Mail sender', value: sender });
  if (mail.dayTotal !== null && mail.dayLimit !== null)
    facts.push({
      label: 'Mail today',
      value: `${mail.dayTotal} of ${mail.dayLimit} sent`
    });
  return facts;
};

/** The tenant's apps by kind, as the compact line names them: `cms ok · headless down` */
export const compactLine = (row: TenantRow, main: string | null): string =>
  (
    [
      ['cms', appCell(row, 'cms')],
      ['headless', appCell(row, 'headless')],
      ['version', versionCell(row, main)]
    ] as const
  )
    .filter(([, cell]) => cell !== NONE)
    .map(([name, cell]) => `${name} ${cell.text}`)
    .join(' · ');
