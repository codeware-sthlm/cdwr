import { describe, expect, it } from 'vitest';

import {
  NOW,
  backupState,
  minutesAgo,
  payload,
  shared,
  tenant
} from '../../tenants/fixtures';
import { tenantsView } from '../../tenants/status';

import { databaseRows } from './database';

const rowsOf = (...rows: Parameters<typeof payload>[0]) =>
  databaseRows(tenantsView(payload(rows), NOW), NOW);

const sharedWith = (byApplication: Record<string, number>) =>
  shared({
    db: {
      sizeBytes: 120 * 2 ** 20,
      sessions: 5,
      poolerSessions: 3,
      byApplication,
      connections: 3,
      limit: 57,
      peak: { connections: 9, at: '2026-10-29T08:15:00.000Z' },
      opened: 4
    },
    backup: backupState(10)
  });

describe('databaseRows', () => {
  it('gives nothing until the platform data is ready', () => {
    expect(databaseRows({ kind: 'loading' }, NOW)).toEqual([]);
    expect(databaseRows({ kind: 'empty' }, NOW)).toEqual([]);
  });

  it('puts the shared Postgres first, then the tenants by slug', () => {
    const rows = rowsOf(tenant('zed'), tenant('acme'), sharedWith({}));
    expect(rows.map((r) => r.key)).toEqual(['_shared', 'acme', 'zed']);
    expect(rows.map((r) => r.shared)).toEqual([true, false, false]);
    expect(rows[0].name).toBe('Shared Postgres');
    expect(rows[1].name).toBe('ACME');
  });

  it('draws the shared row from its own figures', () => {
    const [row] = rowsOf(sharedWith({}));
    expect(row).toMatchObject({
      connections: { text: '3 of 57', tone: 'ok' },
      peak: '9 at 08:15 UTC',
      sessions: '5',
      size: '120 MiB',
      pooler: '3'
    });
  });

  it('counts a tenant without a db by its apps among the shared row', () => {
    const rows = rowsOf(
      tenant('acme'),
      sharedWith({ 'cdwr-cms-acme': 2, 'cdwr-headless-acme': 1, other: 9 })
    );
    expect(rows[1]).toMatchObject({
      sessions: '3',
      connections: { text: '–' },
      size: '–',
      pooler: '–',
      peak: '–'
    });
  });

  it('shows a dash for a tenant no application name matches', () => {
    expect(rowsOf(tenant('acme'), sharedWith({}))[1].sessions).toBe('–');
  });

  it('prefers the tenant row own db when it has one', () => {
    const own = tenant('acme', {
      db: {
        sizeBytes: 8 * 2 ** 20,
        sessions: 7,
        poolerSessions: 2,
        byApplication: {},
        connections: 4,
        limit: 20,
        peak: null,
        opened: null
      }
    });
    const rows = rowsOf(own, sharedWith({ 'cdwr-cms-acme': 2 }));
    expect(rows[1]).toMatchObject({
      sessions: '7',
      size: '8 MiB',
      pooler: '2',
      connections: { text: '4 of 20' }
    });
  });

  it('keeps backups on the shared row only', () => {
    const rows = rowsOf(tenant('acme'), sharedWith({}));
    expect(rows[0].backup).toEqual({
      newest: '10 h ago',
      lastRun: '10 h ago · ok',
      count: '7',
      size: '48 MiB',
      failed: false
    });
    expect(rows[1].backup).toEqual({
      newest: '–',
      lastRun: '–',
      count: '–',
      size: '–',
      failed: false
    });
  });

  it('marks a failed last run', () => {
    const [row] = rowsOf(
      shared({
        backup: backupState(10, {
          lastRun: { at: minutesAgo(5), ok: false, error: 'disk full' }
        })
      })
    );
    expect(row.backup.lastRun).toBe('5 min ago · failed');
    expect(row.backup.failed).toBe(true);
  });
});
