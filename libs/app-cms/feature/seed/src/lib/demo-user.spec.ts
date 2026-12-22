import { type Stub, fakePayload } from '@codeware/shared/util/testing/payload';
import type { Payload } from 'payload';
import { describe, expect, it, vi } from 'vitest';

import {
  DEMO_WORDS,
  SHOWCASE_DEMO_CONTEXT,
  clearDemoPassword,
  ensureDemoUser,
  generateDemoPassword,
  rotateDemoPassword
} from './demo-user';

const payloadWith = (existing: Array<{ id: number }> = []) => {
  const find = vi.fn<Stub<'find'>>(async () => ({
    docs: existing
  }));
  const create = vi.fn<Stub<'create'>>(async () => ({ id: 9 }));
  const update = vi.fn<Stub<'update'>>(async () => ({}));
  const unlock = vi.fn<Payload['unlock']>(async () => true);
  const beginTransaction = vi.fn(async () => 'tx');
  const commitTransaction = vi.fn(async () => undefined);
  const rollbackTransaction = vi.fn(async () => undefined);
  return {
    payload: fakePayload({
      find,
      create,
      update,
      unlock,
      db: { beginTransaction, commitTransaction, rollbackTransaction }
    }),
    find,
    create,
    update,
    unlock,
    commitTransaction,
    rollbackTransaction
  };
};

const membership = {
  name: 'Demo',
  description: null,
  role: 'user',
  tenants: [{ tenant: 3, role: 'user' }],
  _verified: true
};

describe('generateDemoPassword', () => {
  it('draws from 256 distinct ASCII words', () => {
    expect(DEMO_WORDS).toHaveLength(256);
    expect(new Set(DEMO_WORDS).size).toBe(256);
    for (const word of DEMO_WORDS) {
      expect(word).toMatch(/^[a-z]{3,}$/);
    }
  });

  it('joins four words and two digits', () => {
    const picks = [0, 1, 2, 255, 7];
    const pick = vi.fn(() => picks.shift() ?? 0);

    expect(generateDemoPassword(pick)).toBe('acorn-amber-anchor-zinc-07');
  });

  it('meets the 12-character minimum', () => {
    for (let i = 0; i < 50; i++) {
      expect(generateDemoPassword()).toMatch(/^([a-z]+-){4}\d{2}$/);
    }
  });
});

describe('ensureDemoUser', () => {
  it('creates a verified editor of the workspace when missing', async () => {
    const { payload, create, update } = payloadWith();

    await expect(
      ensureDemoUser(payload, {
        tenantId: 3,
        email: 'demo@resor.cdwr.io',
        name: 'Demo'
      })
    ).resolves.toBe(9);

    expect(update).not.toHaveBeenCalled();
    expect(create.mock.calls[0][0]).toMatchObject({
      collection: 'users',
      data: { ...membership, email: 'demo@resor.cdwr.io' },
      context: SHOWCASE_DEMO_CONTEXT
    });
  });

  it('puts an existing user back to exactly that membership', async () => {
    const { payload, create, update } = payloadWith([{ id: 4 }]);

    await expect(
      ensureDemoUser(payload, {
        tenantId: 3,
        email: 'demo@resor.cdwr.io',
        name: 'Demo'
      })
    ).resolves.toBe(4);

    expect(create).not.toHaveBeenCalled();
    const args = update.mock.calls[0][0];
    expect(args).toMatchObject({
      collection: 'users',
      id: 4,
      data: membership
    });
    expect(args['data']).not.toHaveProperty('password');
  });
});

describe('rotateDemoPassword', () => {
  const login = { tenantId: 3, userId: 4, email: 'demo@resor.cdwr.io' };

  it('sets the password and shows the same one, in one transaction', async () => {
    const { payload, update, unlock, commitTransaction } = payloadWith();

    await rotateDemoPassword(payload, login, 'otter-lantern-fjord-maple-42');

    expect(update.mock.calls[0][0]).toMatchObject({
      collection: 'users',
      id: 4,
      data: { password: 'otter-lantern-fjord-maple-42', totpSecret: null },
      context: SHOWCASE_DEMO_CONTEXT,
      req: { transactionID: 'tx' }
    });
    expect(unlock.mock.calls[0][0]).toMatchObject({
      collection: 'users',
      data: { email: 'demo@resor.cdwr.io' },
      req: { transactionID: 'tx' }
    });
    expect(update.mock.calls[1][0]).toMatchObject({
      collection: 'tenants',
      id: 3,
      data: { demoPassword: 'otter-lantern-fjord-maple-42' },
      req: { transactionID: 'tx' }
    });
    expect(commitTransaction).toHaveBeenCalledWith('tx');
  });

  it('rolls both back when the tenant write fails', async () => {
    const { payload, update, commitTransaction, rollbackTransaction } =
      payloadWith();
    update
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('db gone'));

    await expect(rotateDemoPassword(payload, login)).rejects.toThrow('db gone');

    expect(rollbackTransaction).toHaveBeenCalledWith('tx');
    expect(commitTransaction).not.toHaveBeenCalled();
  });

  it('writes nothing when no transaction starts', async () => {
    const { payload, update, unlock } = payloadWith();
    vi.mocked(payload.db.beginTransaction).mockResolvedValueOnce(null);

    await expect(rotateDemoPassword(payload, login)).rejects.toThrow(
      'started no transaction'
    );

    expect(update).not.toHaveBeenCalled();
    expect(unlock).not.toHaveBeenCalled();
  });
});

describe('clearDemoPassword', () => {
  it('empties the shown password', async () => {
    const { payload, update } = payloadWith();

    await clearDemoPassword(payload, 3);

    expect(update.mock.calls[0][0]).toMatchObject({
      collection: 'tenants',
      id: 3,
      data: { demoPassword: null }
    });
  });
});
