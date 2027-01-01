import type { User } from '@codeware/shared/util/payload-types';
import type { Condition } from 'payload';
import { vi } from 'vitest';

import { showWorkspacesTab } from './show-workspaces-tab';

// ESM-only, and not what is under test
vi.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: vi.fn()
}));

type Options = Parameters<Condition<User>>[2];

const system = { id: 1, role: 'system-user', tenants: [] };
const admin = { id: 2, role: 'user', tenants: [{ tenant: 7, role: 'admin' }] };
const member = { id: 3, role: 'user', tenants: [{ tenant: 7, role: 'user' }] };

const show = (
  data: Partial<User>,
  user: unknown,
  operation: 'create' | 'update' = 'update'
) => showWorkspacesTab(data, {}, { operation, user } as unknown as Options);

describe('showWorkspacesTab', () => {
  it('shows the tab to a system user editing a workspace user', () => {
    expect(show({ role: 'user' }, system)).toBe(true);
  });

  it('hides the tab on a system user document', () => {
    expect(show({ role: 'system-user' }, system)).toBe(false);
  });

  it('shows the tab while creating a user with no workspaces yet', () => {
    expect(show({}, admin, 'create')).toBe(true);
  });

  // The tab hidden on load leaves `tenants` out of the form, so the next
  // change reads as an existing user with no workspaces
  it.each([
    ['a member', member],
    ['a workspace admin', admin]
  ])('keeps the tab hidden for %s editing an existing user', (_, user) => {
    expect(show({ name: 'Ada' }, user)).toBe(false);
  });

  it('keeps the tab for an admin who empties the rows on edit', () => {
    expect(show({ name: 'Ada', tenants: [] }, admin)).toBe(true);
  });

  it('hides emptied rows from a member who administers no workspace', () => {
    expect(show({ name: 'Ada', tenants: [] }, member)).toBe(false);
  });

  it('shows the tab to an admin of every workspace of the user', () => {
    expect(
      show({ tenants: [{ tenant: 7, role: 'user' }] } as Partial<User>, admin)
    ).toBe(true);
  });

  it('hides the tab from a member who administers none of them', () => {
    expect(
      show({ tenants: [{ tenant: 7, role: 'user' }] } as Partial<User>, member)
    ).toBe(false);
  });
});
