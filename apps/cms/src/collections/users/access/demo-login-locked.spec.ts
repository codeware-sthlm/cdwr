import type { FieldAccess } from 'payload';

import { demoLoginLocked } from './demo-login-locked';

type Args = Parameters<FieldAccess>[0];

const DEMO = 'demo@tours.cdwr.io';

const canUpdate = (
  doc: Record<string, unknown> | undefined,
  context: Record<string, unknown> = {}
) =>
  demoLoginLocked({
    doc,
    req: { context, user: { id: 1, role: 'system-user' } }
  } as unknown as Args);

describe('demoLoginLocked', () => {
  it.each([
    ['the demo login', DEMO],
    ['the demo login in other case', ' Demo@Tours.cdwr.io']
  ])('locks %s, for a system user too', (_, email) => {
    expect(canUpdate({ id: 4, email })).toBe(false);
  });

  it('lets the nightly renewal change the demo login', () => {
    expect(canUpdate({ id: 4, email: DEMO }, { showcaseDemo: true })).toBe(
      true
    );
  });

  it('leaves another user editable', () => {
    expect(canUpdate({ id: 5, email: 'ada@example.com' })).toBe(true);
  });

  it('leaves a new user editable', () => {
    expect(canUpdate(undefined)).toBe(true);
  });
});
