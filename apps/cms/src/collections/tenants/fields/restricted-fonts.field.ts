import { systemUserAccess } from '@codeware/app-cms/util/access';
import { enumName } from '@codeware/app-cms/util/db';
import { hasRole, isTenant } from '@codeware/app-cms/util/misc';
import { FONT_FAMILIES } from '@codeware/shared/util/color';
import type { FieldAccess, SelectField } from 'payload';

/**
 * Only a system user, and the tenant itself: its site reads the grant through
 * the tenant its api key authenticates as. Editors can read their workspace,
 * so without this they would see, and could infer, a licence they don't hold.
 */
export const readRestrictedFonts: FieldAccess = ({ req: { user }, doc }) =>
  hasRole(user, 'system-user') || (isTenant(user) && user.id === doc?.id);

/**
 * The licensed typefaces the workspace's sites may embed.
 *
 * A licence is an entitlement of the site being served, so it lives on the
 * workspace, and only a system user may grant it: an editor must not grant
 * their own workspace a licence. The options are the restricted faces of the
 * font registry, so a grant can't hold a typo; a new licensed face needs a
 * migration for the enum.
 */
export const restrictedFontsField: SelectField = {
  name: 'restrictedFonts',
  type: 'select',
  hasMany: true,
  label: { en: 'Licensed fonts', sv: 'Licensierade typsnitt' },
  enumName: enumName('tenant_restricted_fonts'),
  options: FONT_FAMILIES.filter((font) => font.restricted).map((font) => ({
    label: font.label,
    value: font.id
  })),
  access: {
    create: systemUserAccess,
    read: readRestrictedFonts,
    update: systemUserAccess
  },
  admin: {
    description: {
      en: "The licensed typefaces this workspace's sites may embed. Grant one only where Codeware's licence covers the site.",
      sv: 'De licensierade typsnitt som arbetsytans webbplatser får bädda in. Ge bara ett där Codewares licens täcker webbplatsen.'
    }
  }
};
