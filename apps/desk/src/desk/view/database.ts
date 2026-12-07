import { SHARED_KEY, utcClock } from '@codeware/shared/util/platform-problems';
import type { TenantRow } from '@codeware/shared/util/platform-problems';

import { type Cell, type Tone, sessionsCell } from '../../tenants/cells';
import type { TenantsView } from '../../tenants/status';
import { bytes, seenAgo } from '../format';

// The Database page: the shared Postgres and what each tenant holds of it. Pure; the page draws it.

const NONE = '–';

/** What the NUC kept of the shared database's dumps, as the columns show them */
export type BackupCells = {
  /** How long ago the newest dump was made */
  newest: string;
  /** When the last run went, and whether it worked */
  lastRun: string;
  /** Dumps kept */
  count: string;
  /** The newest dump's size */
  size: string;
  /** Whether the last run failed */
  failed: boolean;
};

export type DatabaseRow = {
  /** `_shared` or the tenant's slug */
  key: string;
  name: string;
  shared: boolean;
  /** Client connections against the usable limit */
  connections: { text: string; tone: Tone };
  /** The most connections seen today, and when */
  peak: string;
  sessions: string;
  size: string;
  pooler: string;
  /** Only the shared row has backups; a tenant's cells are dashes */
  backup: BackupCells;
};

const SHARED_NAME = 'Shared Postgres';

const noBackup: BackupCells = {
  newest: NONE,
  lastRun: NONE,
  count: NONE,
  size: NONE,
  failed: false
};

const backupCells = (row: TenantRow, now: Date): BackupCells => {
  const b = row.backup;
  if (!b) return noBackup;
  return {
    newest: b.newestAt ? seenAgo(b.newestAt, now) : NONE,
    lastRun: b.lastRun
      ? `${seenAgo(b.lastRun.at, now)} · ${b.lastRun.ok ? 'ok' : 'failed'}`
      : NONE,
    count: String(b.count),
    size: b.bytes === null ? NONE : bytes(b.bytes),
    failed: b.lastRun?.ok === false
  };
};

const connectionsCell = (row: TenantRow): Cell => {
  const db = row.db;
  if (!db || db.connections === null || db.limit === null || db.limit <= 0)
    return { text: NONE, tone: 'muted' };
  return sessionsCell(row, db);
};

/**
 * One row per server: the shared Postgres first, then a row per tenant. A tenant row carries its own
 * `db` on newer rows; otherwise its sessions are the shared row's count for its apps' names.
 */
export const databaseRows = (
  tenants: TenantsView,
  now: Date
): DatabaseRow[] => {
  if (tenants.kind !== 'ready') return [];
  const sharedDb = tenants.shared?.row.db ?? null;
  const entries = [
    ...(tenants.shared ? [tenants.shared] : []),
    ...tenants.tenants
  ];
  return entries.map(({ row }): DatabaseRow => {
    const shared = row.key === SHARED_KEY;
    const db = row.db;
    return {
      key: row.key,
      name: shared ? SHARED_NAME : (row.name ?? row.key),
      shared,
      connections: connectionsCell(row),
      peak: db?.peak
        ? `${db.peak.connections} at ${utcClock(db.peak.at)} UTC`
        : NONE,
      sessions: db ? String(db.sessions) : sessionsCell(row, sharedDb).text,
      size: db?.sizeBytes == null ? NONE : bytes(db.sizeBytes),
      pooler: db?.pooler == null ? NONE : String(db.pooler),
      backup: shared ? backupCells(row, now) : noBackup
    };
  });
};
