// @vitest-environment node
import { colorFor, parseServerMessage } from '@codeware/app-cms/util/collab';
import { type Mock, vi } from 'vitest';

import { collabRelay } from './collab-relay';
import { COLLAB_CHANNEL } from './relay';
import { publishSaved } from './saved-hook';

// ESM-only package the access and misc barrels pull in
vi.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: vi.fn()
}));
vi.mock('./collab-relay', () => ({ collabRelay: vi.fn() }));
// A stand-in for drizzle's tag that keeps the parts for the assertions
vi.mock('@payloadcms/db-postgres', () => ({
  sql: Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => ({
      strings: [...strings],
      values
    }),
    { join: (items: unknown[]) => ({ joined: items }) }
  )
}));

const publish = vi.fn();
const execute = vi.fn();
const warn = vi.fn();
const sessionDb = { session: true };

const user = { id: 3, collection: 'users', name: 'Ada' };
const tenantKey = { id: 7, collection: 'tenants', slug: 'moon' };
const result = { id: 12, updatedAt: '2026-01-02T03:04:05.000Z', tenant: 7 };

type Hook = Parameters<typeof publishSaved>[0];

const run = (
  overrides: {
    args?: Record<string, unknown>;
    operation?: string;
    user?: unknown;
    transactionID?: unknown;
  } = {}
) =>
  publishSaved({
    args: overrides.args ?? {},
    collection: { slug: 'pages' },
    operation: overrides.operation ?? 'updateByID',
    result,
    req: {
      user: 'user' in overrides ? overrides.user : user,
      transactionID: overrides.transactionID,
      payload: {
        db: { sessions: { '9': { db: sessionDb } }, execute },
        logger: { warn }
      }
    }
  } as unknown as Hook);

/** The payloads handed to `pg_notify`, as parsed envelopes */
const notified = () => {
  const { sql, db } = execute.mock.calls[0][0] as {
    db: unknown;
    sql: { values: unknown[] };
  };
  const joined = sql.values[1] as { joined: Array<{ values: string[] }> };
  return {
    db,
    channel: sql.values[0],
    envelopes: joined.joined.map((part) => JSON.parse(part.values[0]))
  };
};

beforeEach(() => {
  vi.resetAllMocks();
  (collabRelay as Mock).mockReturnValue({ publish });
});

describe('publishSaved', () => {
  it('returns the result untouched', async () => {
    expect(await run()).toBe(result);
  });

  it.each([
    ['an autosave', { args: { autosave: true } }],
    ['another operation', { operation: 'update' }],
    ['a create', { operation: 'create' }],
    ['no user', { user: null }]
  ])('sends nothing for %s', async (_name, overrides) => {
    expect(await run({ transactionID: 9, ...overrides })).toBe(result);

    expect(execute).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('notifies on the transaction connection, so it waits for the commit', async () => {
    await run({ transactionID: Promise.resolve(9) });

    const { db, channel, envelopes } = notified();
    expect(db).toBe(sessionDb);
    expect(channel).toBe(COLLAB_CHANNEL);
    expect(envelopes).toHaveLength(1);
    expect(envelopes[0].room).toBe('7:pages:12');
    expect(parseServerMessage(envelopes[0].message)).toEqual({
      type: 'saved',
      versionId: result.updatedAt,
      from: { id: '3', name: 'Ada', color: colorFor('3') },
      at: expect.any(Number)
    });
    expect(publish).not.toHaveBeenCalled();
  });

  it('publishes through the relay without a transaction', async () => {
    await run();

    expect(execute).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledWith(
      '7:pages:12',
      expect.objectContaining({ type: 'saved', versionId: result.updatedAt })
    );
  });

  it('names a tenant key by its collection and id', async () => {
    await run({ user: tenantKey });

    const message = publish.mock.calls[0][1];
    expect(parseServerMessage(message)).toBeTruthy();
    expect(message.from).toEqual({
      id: 'tenants:7',
      name: 'moon',
      color: colorFor('tenants:7')
    });
  });

  it('only warns when the database throws', async () => {
    execute.mockRejectedValue(new Error('down'));

    expect(await run({ transactionID: 9 })).toBe(result);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('only warns when the transaction is gone', async () => {
    expect(await run({ transactionID: 5 })).toBe(result);

    expect(execute).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('only warns when the relay throws', async () => {
    publish.mockRejectedValue(new Error('down'));

    expect(await run()).toBe(result);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
