import type { CheckboxField } from 'payload';

/**
 * Whether the workspace is one of the platform's showcases: a public demo site
 * put back to its definition every night.
 *
 * Nobody sets it here. It follows the repository's showcase registry and is
 * written only with `overrideAccess` — by `cdwr tenant apply-site`, the seed and
 * the nightly job — so the admin and the REST api can neither raise nor clear it.
 */
export const showcaseField: CheckboxField = {
  name: 'showcase',
  type: 'checkbox',
  label: { en: 'Showcase', sv: 'Showcase' },
  defaultValue: false,
  access: {
    create: () => false,
    update: () => false
  },
  admin: {
    readOnly: true,
    description: {
      en: "Set from the repository's showcase registry. It cannot be changed here.",
      sv: 'Sätts från repots register över showcases. Kan inte ändras här.'
    }
  }
};
