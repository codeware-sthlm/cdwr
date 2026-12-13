import type { Field } from 'payload';

import { demoLoginLocked } from '../access/demo-login-locked';

/**
 * Payload's login password, merged over its own with no column. Payload's Auth
 * view shows "Change password" when this field has no permission entry or its
 * entry allows update. Read stays allowed so the entry survives sanitizing on a
 * demo login, whose update is denied, and the button is hidden there. Nothing
 * is read: the field is virtual and Payload deletes the password after hashing
 */
export const passwordField = (): Field => ({
  name: 'password',
  type: 'text',
  virtual: true,
  access: {
    read: () => true,
    update: demoLoginLocked
  },
  admin: { disabled: true }
});
