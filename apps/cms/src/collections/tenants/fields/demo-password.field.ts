import { hasRole, isTenant } from '@codeware/app-cms/util/misc';
import type { TextField } from 'payload';

/**
 * The password of a showcase's demo login, shown on the site's banner.
 *
 * Filled by the demo-user rotation, never by a request: no one can write it
 * through the api. Only a system user can read it back, and the tenant itself
 * (`isTenant` with its own id), because the site banner reads it server-side
 * through the tenant its api key authenticates as. Payload's apiKey strategy
 * reads that tenant with overrideAccess, so the field is present on
 * `payload.tenant` regardless.
 */
export const demoPasswordField: TextField = {
  name: 'demoPassword',
  type: 'text',
  access: {
    create: () => false,
    update: () => false,
    read: ({ req: { user }, doc }) =>
      hasRole(user, 'system-user') || (isTenant(user) && user.id === doc?.id)
  },
  admin: {
    hidden: true,
    disableListColumn: true
  }
};
