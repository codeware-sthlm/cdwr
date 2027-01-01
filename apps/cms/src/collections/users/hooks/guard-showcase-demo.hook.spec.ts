// @vitest-environment node
import type {
  CollectionBeforeChangeHook,
  CollectionBeforeDeleteHook,
  CollectionBeforeOperationHook
} from 'payload';
import { vi } from 'vitest';

import {
  guardShowcaseDemoDeleteHook,
  guardShowcaseDemoHook,
  guardShowcaseDemoOperationHook
} from './guard-showcase-demo.hook';

vi.mock('payload', () => ({ APIError: Error }));
vi.mock('@codeware/app-cms/util/i18n', () => ({
  customT: () => (key: string) => key
}));

type ChangeArgs = Parameters<CollectionBeforeChangeHook>[0];
type DeleteArgs = Parameters<CollectionBeforeDeleteHook>[0];
type OperationArgs = Parameters<CollectionBeforeOperationHook<'users'>>[0];

const DEMO = 'demo@tours.cdwr.io';
const LOCKED = 'authentication:demoLoginLocked';

const change = (
  data: Record<string, unknown>,
  {
    email = DEMO,
    operation = 'update',
    context = {}
  }: {
    email?: string;
    operation?: 'create' | 'update';
    context?: Record<string, unknown>;
  } = {}
) =>
  guardShowcaseDemoHook({
    context,
    data,
    operation,
    originalDoc: operation === 'update' ? { id: 4, email } : undefined,
    req: { t: vi.fn(), user: { id: 1 } }
  } as unknown as ChangeArgs);

describe('guardShowcaseDemoHook', () => {
  it.each([
    ['a new password', { password: 'otter-lantern-fjord-maple-42' }],
    ['a new email', { email: 'mine@example.com' }],
    ['a TOTP enrolment', { totpSecret: 'JBSWY3DPEHPK3PXP' }],
    ['a new name', { name: 'Visitor' }],
    ['a new description', { description: 'Hello' }]
  ])('refuses %s on a demo login', (_, data) => {
    expect(() => change(data)).toThrow(LOCKED);
  });

  it('refuses a TOTP enrolment that comes with no user', () => {
    expect(() =>
      guardShowcaseDemoHook({
        context: {},
        data: { totpSecret: 'JBSWY3DPEHPK3PXP' },
        operation: 'update',
        originalDoc: { id: 4, email: DEMO },
        req: { t: vi.fn() }
      } as unknown as ChangeArgs)
    ).toThrow(LOCKED);
  });

  it('lets the platform renewal change the password and clear TOTP', () => {
    const data = { password: 'otter-lantern-fjord-maple-42', totpSecret: null };
    expect(change(data, { context: { showcaseDemo: true } })).toBe(data);
  });

  it('lets the platform renewal change the name', () => {
    const data = { name: 'Demo' };
    expect(change(data, { context: { showcaseDemo: true } })).toBe(data);
  });

  it('lets a demo login resend its stored name and description', () => {
    const data = { name: 'Demo', description: '' };
    expect(
      guardShowcaseDemoHook({
        context: {},
        data,
        operation: 'update',
        originalDoc: { id: 4, email: DEMO, name: 'Demo', description: null },
        req: { t: vi.fn(), user: { id: 1 } }
      } as unknown as ChangeArgs)
    ).toBe(data);
  });

  it.each([
    ['the same email', { email: DEMO }],
    ['the same email in other case', { email: ' Demo@Tours.cdwr.io' }],
    ['a cleared TOTP', { totpSecret: null }]
  ])('lets a demo login send %s', (_, data) => {
    expect(change(data)).toBe(data);
  });

  it('leaves another user alone', () => {
    const data = {
      password: 'a brand new password',
      email: 'new@example.com',
      name: 'Ada'
    };
    expect(change(data, { email: 'ada@example.com' })).toBe(data);
  });

  it.each([
    ['an update', 'update' as const],
    ['a create', 'create' as const]
  ])('refuses %s that takes a demo email', (_, operation) => {
    expect(() =>
      change(
        { email: ' Demo@Tours.cdwr.io ' },
        { operation, email: 'ada@example.com' }
      )
    ).toThrow(LOCKED);
  });
});

describe('guardShowcaseDemoOperationHook', () => {
  const run = (operation: string, email: string) =>
    guardShowcaseDemoOperationHook({
      args: { data: { email } },
      operation,
      req: { t: vi.fn() }
    } as unknown as OperationArgs);

  it('refuses a demo login its reset mail', () => {
    expect(() => run('forgotPassword', DEMO)).toThrow(LOCKED);
  });

  it.each([
    ['another user a reset mail', 'forgotPassword', 'ada@example.com'],
    ['a demo login its login', 'login', DEMO]
  ])('lets %s through', (_, operation, email) => {
    expect(run(operation, email)).toEqual({ data: { email } });
  });
});

describe('guardShowcaseDemoDeleteHook', () => {
  const remove = (email: string | undefined, user: unknown = { id: 1 }) => {
    const findByID = vi.fn(async () => (email ? { id: 4, email } : null));
    return guardShowcaseDemoDeleteHook({
      id: 4,
      req: { t: vi.fn(), user, payload: { findByID } }
    } as unknown as DeleteArgs);
  };

  it('refuses a person deleting a demo login', async () => {
    await expect(remove(DEMO)).rejects.toThrow(LOCKED);
  });

  it('lets a person delete another user', async () => {
    await expect(remove('ada@example.com')).resolves.toBeUndefined();
  });

  it('lets the platform delete a demo login', async () => {
    await expect(remove(DEMO, null)).resolves.toBeUndefined();
  });
});
