import type { Access, Condition, Config } from 'payload';
import { payloadTotp, totpAccess } from 'payload-totp';
import { type Mock, vi } from 'vitest';

import {
  getTotpPlugins,
  hideDemoTotpSetup,
  publicFileAccess
} from './get-totp-plugins';

const { wrapped } = vi.hoisted(() => ({ wrapped: vi.fn() }));
vi.mock('payload-totp', () => ({
  payloadTotp: vi.fn(() => 'payload-totp-plugin'),
  totpAccess: vi.fn(() => wrapped)
}));
// The misc barrel reaches an ESM-only module that the specs cannot load
vi.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({}));
vi.mock('./totp-trust.plugin', () => ({
  totpTrustAfterVerify: 'after-verify',
  totpTrustPlugin: 'trust-plugin'
}));
vi.mock('./totp-enrolment.plugin', () => ({
  totpEnrolmentPlugin: vi.fn(() => 'enrolment-plugin')
}));

const totpAccessMock = vi.mocked(totpAccess);

type AccessArgs = Parameters<Access>[0];

const args = (user: unknown, isReadingStaticFile: boolean) =>
  ({ req: { user }, isReadingStaticFile }) as unknown as AccessArgs;

describe('publicFileAccess', () => {
  beforeEach(() => {
    totpAccessMock.mockClear();
    wrapped.mockReset().mockReturnValue('totp-result');
  });

  it.each([
    { inner: true, expected: true },
    { inner: false, expected: false },
    {
      inner: { _status: { equals: 'published' } },
      expected: { _status: { equals: 'published' } }
    }
  ])(
    'anonymous static file read returns the inner result $expected',
    async ({ inner, expected }) => {
      const innerAccess = vi.fn().mockResolvedValue(inner);

      const call = args(null, true);
      expect(await publicFileAccess(innerAccess)(call)).toEqual(expected);
      expect(innerAccess).toHaveBeenCalledWith(call);
      expect(totpAccessMock).not.toHaveBeenCalled();
    }
  );

  it('reads a static file as a visitor for a session owing its code', async () => {
    const innerAccess = vi.fn().mockResolvedValue(true);
    const pending = {
      id: 1,
      role: 'user',
      tenants: [{ tenant: 7, role: 'reader' }],
      _strategy: 'local-jwt',
      hasTotp: true
    };

    expect(await publicFileAccess(innerAccess)(args(pending, true))).toBe(true);
    expect(innerAccess.mock.calls[0][0].req.user).toBeNull();
    expect(totpAccessMock).not.toHaveBeenCalled();
  });

  it('refuses an anonymous static file read without an inner access', () => {
    expect(publicFileAccess(undefined)(args(undefined, true))).toBe(false);
    expect(totpAccessMock).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'a signed-in static file read', user: { id: 1 }, isStatic: true },
    { name: 'an anonymous non-file read', user: null, isStatic: false },
    { name: 'a signed-in non-file read', user: { id: 1 }, isStatic: false }
  ])('delegates $name to totpAccess', ({ user, isStatic }) => {
    const innerAccess = vi.fn();
    const call = args(user, isStatic);

    expect(publicFileAccess(innerAccess)(call)).toBe('totp-result');
    expect(totpAccessMock).toHaveBeenCalledWith(innerAccess);
    expect(wrapped).toHaveBeenCalledWith(call);
    expect(innerAccess).not.toHaveBeenCalled();
  });

  it('delegates without an inner access', () => {
    const call = args(null, false);

    publicFileAccess(undefined)(call);

    expect(totpAccessMock).toHaveBeenCalledWith(undefined);
    expect(wrapped).toHaveBeenCalledWith(call);
  });
});

describe('getTotpPlugins', () => {
  it('runs the enrolment wrapper first, public files next, payloadTotp then the trust plugin', () => {
    const plugins = getTotpPlugins();

    // A visitor's file read must skip the enrolment wrapper too, so public
    // files wraps it rather than the other way round
    expect(plugins).toHaveLength(5);
    expect(plugins[0]).toBe('enrolment-plugin');
    expect(plugins[1]).toEqual(expect.any(Function));
    expect(plugins[2]).toBe('payload-totp-plugin');
    expect(plugins[3]).toBe('trust-plugin');
    expect(plugins[4]).toBe(hideDemoTotpSetup);
    expect(payloadTotp).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'users',
        forceSetup: false,
        afterVerify: 'after-verify'
      })
    );
  });

  it('makes media and stock-media skip the totp read wrapper', async () => {
    const [, publicFiles] = getTotpPlugins();
    const read = vi.fn();
    const config = {
      collections: [
        { slug: 'media', access: { read, update: vi.fn() } },
        { slug: 'stock-media', access: {} },
        { slug: 'pages', access: { read } }
      ]
    } as unknown as Config;

    const result = await (publicFiles as (c: Config) => Config)(config);
    const [media, stock, pages] = result.collections as Array<{
      access: { read: unknown };
      custom?: unknown;
    }>;

    expect(media.access.read).not.toBe(read);
    expect(media.custom).toEqual({
      totp: { disableAccessWrapper: { read: true } }
    });
    expect(stock.custom).toEqual({
      totp: { disableAccessWrapper: { read: true } }
    });
    expect(pages.access.read).toBe(read);
    expect(pages.custom).toBeUndefined();
  });
});

describe('hideDemoTotpSetup', () => {
  const setupField = (own?: Mock) => {
    const field = {
      name: 'totpSecretUI',
      type: 'ui',
      admin: { disableListColumn: true, condition: own }
    };
    const config = {
      collections: [
        { slug: 'users', fields: [{ name: 'name', type: 'text' }, field] },
        { slug: 'pages', fields: [field] }
      ]
    } as unknown as Config;
    const [users, pages] = (hideDemoTotpSetup(config) as Config)
      .collections as Array<{
      fields: Array<{ admin?: { condition?: Condition } }>;
    }>;
    return { field, users, pages };
  };

  const show = (condition: Condition | undefined, email: string) =>
    condition?.({ email }, {}, {} as Parameters<Condition>[2]);

  it('hides the setup on a demo login', () => {
    const { users } = setupField();
    expect(show(users.fields[1].admin?.condition, 'demo@tours.cdwr.io')).toBe(
      false
    );
  });

  it('shows the setup to another user', () => {
    const { users } = setupField();
    expect(show(users.fields[1].admin?.condition, 'ada@example.com')).toBe(
      true
    );
  });

  it("keeps the field's own condition", () => {
    const own = vi.fn(() => false);
    const { users } = setupField(own);
    expect(show(users.fields[1].admin?.condition, 'ada@example.com')).toBe(
      false
    );
    expect(own).toHaveBeenCalled();
  });

  it('leaves other fields and collections alone', () => {
    const { field, users, pages } = setupField();
    expect(users.fields[0]).toEqual({ name: 'name', type: 'text' });
    expect(pages.fields[0]).toBe(field);
  });
});
