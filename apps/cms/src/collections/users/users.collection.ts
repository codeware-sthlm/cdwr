import {
  canResetTotp,
  editorUserAccess,
  systemUserAccess,
  systemUserOrTenantAdminAccess
} from '@codeware/app-cms/util/access';
import { enumName } from '@codeware/app-cms/util/db';
import { adminGroups } from '@codeware/app-cms/util/definitions';
import { canEdit, hasNoAdminRoles, isUser } from '@codeware/app-cms/util/misc';
import { isShowcaseDemoEmail } from '@codeware/shared/util/pure';
import { CollectionConfig } from 'payload';

import { adminAccessToAllDocTenants } from './access/admin-access-to-all-doc-tenants';
import { demoLoginLocked } from './access/demo-login-locked';
import { hidesVerified } from './access/hides-verified';
import { passwordField } from './fields/password.field';
import { statsAccountField } from './fields/stats-account.field';
import { tenantsArrayField } from './fields/tenants-array.field';
import { forgotPasswordMail } from './forgot-password-email';
import { applyTenantLocaleHook } from './hooks/apply-tenant-locale.hook';
import { ensureTenantHook } from './hooks/ensure-tenant.hook';
import { forgetTrustOnPasswordChangeHook } from './hooks/forget-trust-on-password-change.hook';
import { forgetTrustOnPasswordResetHook } from './hooks/forget-trust-on-password-reset.hook';
import {
  guardShowcaseDemoDeleteHook,
  guardShowcaseDemoHook,
  guardShowcaseDemoOperationHook
} from './hooks/guard-showcase-demo.hook';
import {
  guardUserManagementDeleteHook,
  guardUserManagementHook
} from './hooks/guard-user-management.hook';
import { loginThrottleHook } from './hooks/login-throttle.hook';
import { mailVerificationAfterCreateHook } from './hooks/mail-verification-after-create.hook';
import { passwordPolicyHook } from './hooks/password-policy.hook';
import {
  deleteStatsAccountHook,
  rememberStatsAccountHook,
  removeStatsTeamMembershipHook
} from './hooks/stats-account-lifecycle.hook';
import { validateTenantsArrayAccessHook } from './hooks/validate-tenants-array-access.hook';
import { verifyOnlySelfServeHook } from './hooks/verify-only-self-serve.hook';
import { verifyTenantModeAccessHook } from './hooks/verify-tenant-mode-access.hook';
import { showWorkspacesTab } from './show-workspaces-tab';
import { userTotpResetEndpoint } from './totp-reset.endpoint';
import { userTotpTrustForgetEndpoint } from './totp-trust-forget.endpoint';
import { verifyEmailMail } from './verify-email';

/**
 * Users collection
 */
const users: CollectionConfig<'users'> = {
  slug: 'users',
  auth: {
    maxLoginAttempts: 5,
    lockTime: 1000 * 60 * 60 * 24,
    // Payload's default, stated so a change to it is a deliberate one. The
    // site's members share this cookie, so it bounds their session too
    tokenExpiration: 60 * 60 * 2,
    // Only self-serve signups are left unverified; see verifyOnlySelfServeHook
    verify: {
      generateEmailHTML: async ({ req, token, user }) =>
        (
          await verifyEmailMail(req.payload, {
            token,
            name: user?.name,
            locale: req.i18n.language === 'sv' ? 'sv' : 'en'
          })
        ).html,
      generateEmailSubject: async ({ req, token, user }) =>
        (
          await verifyEmailMail(req.payload, {
            token,
            name: user?.name,
            locale: req.i18n.language === 'sv' ? 'sv' : 'en'
          })
        ).subject
    },
    forgotPassword: {
      generateEmailHTML: async ({ req, token, user } = {}) =>
        req && token && user
          ? (await forgotPasswordMail({ req, token, user })).html
          : '',
      generateEmailSubject: async ({ req, token, user } = {}) =>
        req && token && user
          ? (await forgotPasswordMail({ req, token, user })).subject
          : ''
    }
  },
  admin: {
    group: adminGroups.settings,
    useAsTitle: 'name',
    defaultColumns: ['name', 'role', 'tenants', 'description'],
    description: {
      en: 'Manage users and their access to workspaces.',
      sv: 'Hantera användare och deras åtkomst till arbetsytor.'
    },
    // Hide from regular users
    hidden: ({ user }) => hasNoAdminRoles(user)
  },
  labels: {
    singular: { en: 'User', sv: 'Användare' },
    plural: { en: 'Users', sv: 'Användare' }
  },
  access: {
    // The admin panel is for managing a site, which is a separate thing from
    // reading one. A user whose every membership is `reader` authenticates
    // through the same login but must never reach the panel.
    admin: ({ req: { user } }) => canEdit(user),
    // Read and unlock fall back to "any authenticated identity", which includes
    // tenant api keys — and those the multi-tenant plugin never scopes
    read: editorUserAccess,
    unlock: systemUserOrTenantAdminAccess,
    create: systemUserOrTenantAdminAccess,
    update: adminAccessToAllDocTenants('allowSelf'),
    delete: adminAccessToAllDocTenants('denySelf')
  },
  endpoints: [userTotpResetEndpoint, userTotpTrustForgetEndpoint],
  hooks: {
    beforeOperation: [
      guardShowcaseDemoOperationHook,
      loginThrottleHook,
      passwordPolicyHook,
      verifyOnlySelfServeHook
    ],
    beforeValidate: [ensureTenantHook, forgetTrustOnPasswordResetHook],
    beforeChange: [
      guardUserManagementHook,
      guardShowcaseDemoHook,
      validateTenantsArrayAccessHook,
      forgetTrustOnPasswordChangeHook
    ],
    beforeDelete: [
      guardUserManagementDeleteHook,
      guardShowcaseDemoDeleteHook,
      rememberStatsAccountHook
    ],
    afterChange: [
      mailVerificationAfterCreateHook,
      removeStatsTeamMembershipHook
    ],
    afterDelete: [deleteStatsAccountHook],
    afterLogin: [verifyTenantModeAccessHook, applyTenantLocaleHook]
  },
  fields: [
    // Payload's own verification flag, which any signed-in user could set;
    // merged over it so only system users can mark an address confirmed
    {
      name: '_verified',
      type: 'checkbox',
      access: {
        create: systemUserAccess,
        update: systemUserAccess
      }
    },
    // Payload's Auth view renders the checkbox regardless of field access
    {
      name: 'verifiedLock',
      type: 'ui',
      admin: {
        disableListColumn: true,
        condition: (_data, _siblings, { user }) => hidesVerified(user),
        components: {
          Field: '@codeware/apps/cms/components/admin/users/VerifiedLock.client'
        }
      }
    },
    // Payload's own login email, merged the same way, so the Auth view shows
    // a demo login's address read-only
    {
      name: 'email',
      type: 'email',
      access: { update: demoLoginLocked }
    },
    passwordField(),
    {
      name: 'demoLoginNotice',
      type: 'ui',
      admin: {
        disableListColumn: true,
        // A stored demo login, not an address typed into a new user
        condition: (data, _, { operation }) =>
          operation === 'update' && isShowcaseDemoEmail(data?.email),
        components: {
          Field:
            '@codeware/apps/cms/components/admin/users/DemoLoginNotice.client'
        }
      }
    },
    {
      type: 'tabs',
      tabs: [
        {
          label: { en: 'Generic', sv: 'Allmänt' },
          fields: [
            {
              name: 'name',
              type: 'text',
              label: { en: 'Name', sv: 'Namn' },
              access: { update: demoLoginLocked },
              required: true
            },
            {
              name: 'role',
              type: 'select',
              label: { en: 'Role', sv: 'Roll' },
              access: {
                // For others than system users the field is read-only with default value
                create: systemUserAccess,
                update: systemUserAccess
              },
              enumName: enumName('user_role'),
              options: [
                { label: { en: 'User', sv: 'Användare' }, value: 'user' },
                {
                  label: { en: 'System User', sv: 'Systemanvändare' },
                  value: 'system-user'
                }
              ],
              admin: {
                description: {
                  en: 'System users have access to manage the whole system and do not need to be members of a workspace. For normal users, it is a requirement to be members of a workspace.',
                  sv: 'Systemanvändare har behörighet att hantera hela systemet och behöver därför inte vara medlemmar i en arbetsyta. För normala användare är det ett krav att vara medlemmar i en arbetsyta.'
                }
              },
              required: true,
              defaultValue: 'user'
            },
            {
              name: 'description',
              type: 'textarea',
              label: { en: 'Description', sv: 'Beskrivning' },
              access: { update: demoLoginLocked },
              admin: {
                description: {
                  en: 'Short description of the user.',
                  sv: 'Kort beskrivning av användaren.'
                }
              },
              maxLength: 200
            },
            {
              name: 'totpReset',
              type: 'ui',
              admin: {
                disableListColumn: true,
                condition: (data, _, { user }) =>
                  !isShowcaseDemoEmail(data?.email) && canResetTotp(user, data),
                components: {
                  Field:
                    '@codeware/apps/cms/components/admin/users/TotpReset.client'
                }
              }
            },
            {
              name: 'totpTrustForget',
              type: 'ui',
              admin: {
                disableListColumn: true,
                // Own account always; another user's as `canResetTotp` allows.
                // Never a demo login, which can't enrol or change its password
                condition: (data, _, { user }) =>
                  isUser(user) &&
                  data?.id !== undefined &&
                  !isShowcaseDemoEmail(data.email) &&
                  (data.id === user.id || canResetTotp(user, data)),
                components: {
                  Field:
                    '@codeware/apps/cms/components/admin/users/TotpTrustForget.client'
                }
              }
            }
          ]
        },
        {
          label: { en: 'Workspaces', sv: 'Arbetsytor' },
          fields: [tenantsArrayField()],
          admin: {
            condition: showWorkspacesTab
          }
        }
      ]
    },
    statsAccountField(),
    // Bumped to end every trusted device at once; never exposed through the API
    {
      name: 'trustEpoch',
      type: 'number',
      defaultValue: 0,
      hidden: true,
      access: {
        read: () => false,
        create: () => false,
        update: () => false
      },
      admin: { hidden: true }
    }
  ]
};

export default users;
