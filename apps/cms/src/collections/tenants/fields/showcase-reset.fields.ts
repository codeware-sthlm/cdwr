import type { DateField, TextField } from 'payload';

/**
 * When the nightly job last tried to put the showcase back to its definition.
 *
 * Hidden, and written only with `overrideAccess` by the reset itself. The
 * platform step reads it for the desk, which flags a showcase not reset for a
 * day.
 */
export const showcaseResetAtField: DateField = {
  name: 'showcaseResetAt',
  type: 'date',
  label: { en: 'Showcase reset', sv: 'Showcase återställd' },
  access: {
    create: () => false,
    update: () => false
  },
  admin: { hidden: true }
};

/** How the last reset went: `ok`, or `failed: ` and why. Written with `showcaseResetAt`. */
export const showcaseResetOutcomeField: TextField = {
  name: 'showcaseResetOutcome',
  type: 'text',
  label: {
    en: 'Showcase reset outcome',
    sv: 'Resultat av showcase-återställningen'
  },
  access: {
    create: () => false,
    update: () => false
  },
  admin: { hidden: true }
};
