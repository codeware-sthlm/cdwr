/** @jest-environment node */
import { stampUpdatedBy } from '@codeware/app-cms/util/definitions';

type Args = Parameters<typeof stampUpdatedBy>[0];

const stamp = (user: unknown, value?: unknown) =>
  stampUpdatedBy({ req: { user }, value } as unknown as Args);

describe('stampUpdatedBy', () => {
  it('replaces a forged id with the signed-in user', () => {
    expect(stamp({ id: 3, collection: 'users' }, 99)).toBe(3);
  });

  it('gives null for a tenant key', () => {
    expect(stamp({ id: 7, collection: 'tenants' }, 99)).toBeNull();
  });

  it('gives null for an agent and for no user', () => {
    expect(stamp({ id: 4, collection: 'agents' }, 99)).toBeNull();
    expect(stamp(null, 99)).toBeNull();
  });
});
