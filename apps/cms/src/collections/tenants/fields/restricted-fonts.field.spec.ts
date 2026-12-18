// The access lib pulls in ESM-only plugin code that Jest cannot load
jest.mock('@codeware/app-cms/util/access', () => ({
  systemUserAccess: () => false
}));
// So does the misc index; the access rule runs on the real helpers
jest.mock('@codeware/app-cms/util/misc', () => ({
  hasRole: jest.requireActual(
    '../../../../../../libs/app-cms/util/misc/src/lib/has-role'
  ).hasRole,
  isTenant: jest.requireActual(
    '../../../../../../libs/app-cms/util/misc/src/lib/is-tenant'
  ).isTenant
}));

import {
  readRestrictedFonts,
  restrictedFontsField
} from './restricted-fonts.field';

type Args = Parameters<typeof readRestrictedFonts>[0];

const read = (user: unknown, doc: unknown) =>
  readRestrictedFonts({ req: { user }, doc } as unknown as Args);

const systemUser = { id: 1, role: 'system-user', tenants: [] };
const editor = { id: 2, role: 'user', tenants: [{ tenant: 7 }] };
const tenant = { id: 7, collection: 'tenants' };

describe('restrictedFontsField', () => {
  it('offers only the licensed faces of the registry', () => {
    expect(restrictedFontsField.options).toEqual([
      { label: 'Nasalization', value: 'nasalization' }
    ]);
  });

  describe('read', () => {
    it('lets a system user read any workspace', () => {
      expect(read(systemUser, { id: 7 })).toBe(true);
    });

    it('lets the tenant read its own grant', () => {
      expect(read(tenant, { id: 7 })).toBe(true);
    });

    it("refuses a tenant another workspace's grant", () => {
      expect(read(tenant, { id: 8 })).toBe(false);
    });

    it('refuses an editor', () => {
      expect(read(editor, { id: 7 })).toBe(false);
    });

    it('refuses an anonymous request', () => {
      expect(read(null, { id: 7 })).toBe(false);
    });
  });
});
