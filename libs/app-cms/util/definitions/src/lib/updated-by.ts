import type { Field, FieldHook } from 'payload';

/**
 * The signed-in user, or `null` for any other identity such as a tenant key.
 * Whatever the request sent is ignored.
 */
export const stampUpdatedBy: FieldHook = ({ req: { user } }) =>
  user?.collection === 'users' ? user.id : null;

/**
 * Who last saved a document.
 *
 * Set from the session on every save, never from the request, so a REST body
 * cannot forge it. A save by a tenant key leaves it empty. Versions keep their
 * own copy, so a restore shows who saved that version. Read-only in the admin.
 */
export const updatedByField = (): Field => ({
  name: 'updatedBy',
  type: 'relationship',
  relationTo: 'users',
  label: { en: 'Saved by', sv: 'Sparad av' },
  hooks: { beforeChange: [stampUpdatedBy] },
  admin: { readOnly: true, position: 'sidebar' }
});
