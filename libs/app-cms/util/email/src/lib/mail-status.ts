import type { PostgresAdapter } from '@payloadcms/db-postgres';
import type { BasePayload } from 'payload';

import type { SendOutcome } from './with-delivery-reporting';

/** What the app runs for mail, written at boot */
export type MailState = {
  enabled: boolean;
  relayHost: string | null;
  relayPort: number | null;
  /** The default sender, `Name <address>` */
  sender: string | null;
};

/** The row's key: the Fly app, else `local` */
export const mailStatusApp = (): string =>
  process.env['FLY_APP_NAME'] || 'local';

/** Today in UTC, `YYYY-MM-DD`: the day Brevo's daily limit is assumed to count */
const utcDay = (now: Date): string => now.toISOString().slice(0, 10);

/** The `mail-status` table, or nothing on a database without it */
const mailStatusTable = (payload: BasePayload) => {
  const adapter = payload.db as unknown as PostgresAdapter;
  const table = adapter.tables?.['mail_status'];
  return table ? { adapter, table } : null;
};

/**
 * `sql` loaded on first use: the barrel reaches cms jest specs, which can't
 * load the ESM-only adapter at runtime
 */
const loadSql = async () => (await import('@payloadcms/db-postgres')).sql;

/**
 * Record what the app runs for mail, once at boot.
 *
 * One upsert by app: the counters and the last success and failure survive a
 * restart. Never throws, since a boot must not stop over its own report.
 */
export async function recordMailState(
  payload: BasePayload,
  state: MailState
): Promise<void> {
  try {
    const found = mailStatusTable(payload);
    if (!found) {
      throw new Error('the mail_status table is missing');
    }
    const { adapter, table } = found;
    const sql = await loadSql();

    await adapter.execute({
      db: adapter.drizzle,
      sql: sql`
        INSERT INTO ${table} AS m (app, enabled, relay_host, relay_port, sender, booted_at)
        VALUES (${mailStatusApp()}, ${state.enabled}, ${state.relayHost}, ${state.relayPort}, ${state.sender}, now())
        ON CONFLICT (app) DO UPDATE SET
          enabled = EXCLUDED.enabled,
          relay_host = EXCLUDED.relay_host,
          relay_port = EXCLUDED.relay_port,
          sender = EXCLUDED.sender,
          booted_at = EXCLUDED.booted_at,
          updated_at = now()`
    });
  } catch (err) {
    payload.logger.warn({
      err,
      msg: '[email] Could not record the mail state'
    });
  }
}

/**
 * Update the sender on the app's row, when it has one.
 *
 * No insert: a missing row is left alone, the boot writes it. Never throws, a
 * settings change must not fail over its own report.
 */
export async function recordMailSender(
  payload: BasePayload,
  sender: string | null
): Promise<void> {
  try {
    const found = mailStatusTable(payload);
    if (!found) {
      throw new Error('the mail_status table is missing');
    }
    const { adapter, table } = found;
    const sql = await loadSql();

    await adapter.execute({
      db: adapter.drizzle,
      sql: sql`
        UPDATE ${table}
        SET sender = ${sender}, updated_at = now()
        WHERE app = ${mailStatusApp()}`
    });
  } catch (err) {
    payload.logger.warn({
      err,
      msg: '[email] Could not record the mail sender'
    });
  }
}

/**
 * Count one send on the app's row.
 *
 * A single statement, so concurrent sends never lose a count; the day's
 * counts start over when the UTC day changes. Throws on a failed write, which
 * {@link withDeliveryReporting} logs without touching the send.
 */
export async function recordMailSend(
  payload: BasePayload,
  outcome: SendOutcome,
  now = new Date()
): Promise<void> {
  const found = mailStatusTable(payload);
  if (!found) {
    throw new Error('the mail_status table is missing');
  }
  const { adapter, table } = found;
  const app = mailStatusApp();
  const day = utcDay(now);
  const sql = await loadSql();

  await adapter.execute({
    db: adapter.drizzle,
    sql: outcome.ok
      ? sql`
        INSERT INTO ${table} AS m (app, enabled, day, sent_day, failed_day, last_success_at)
        VALUES (${app}, true, ${day}, 1, 0, ${now})
        ON CONFLICT (app) DO UPDATE SET
          sent_day = CASE WHEN m.day = EXCLUDED.day THEN m.sent_day + 1 ELSE 1 END,
          failed_day = CASE WHEN m.day = EXCLUDED.day THEN m.failed_day ELSE 0 END,
          day = EXCLUDED.day,
          last_success_at = EXCLUDED.last_success_at,
          updated_at = now()`
      : sql`
        INSERT INTO ${table} AS m (app, enabled, day, sent_day, failed_day, last_failure_at, last_failure_code)
        VALUES (${app}, true, ${day}, 0, 1, ${now}, ${outcome.code})
        ON CONFLICT (app) DO UPDATE SET
          sent_day = CASE WHEN m.day = EXCLUDED.day THEN m.sent_day ELSE 0 END,
          failed_day = CASE WHEN m.day = EXCLUDED.day THEN m.failed_day + 1 ELSE 1 END,
          day = EXCLUDED.day,
          last_failure_at = EXCLUDED.last_failure_at,
          last_failure_code = EXCLUDED.last_failure_code,
          updated_at = now()`
  });
}
