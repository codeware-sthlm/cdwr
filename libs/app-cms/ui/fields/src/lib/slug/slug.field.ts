import { customT } from '@codeware/app-cms/util/i18n';
import { SITE_LOCALES, isLocaleSlug } from '@codeware/shared/util/i18n';
import type { Field, TextField } from 'payload';
import { text } from 'payload/shared';

import { ensureUniqueSlug } from './hooks/ensure-unique-slug';
import { formatSlug } from './hooks/format-slug';

type Slug = (args: {
  /** The field to use as a source for the slug when a slug is not provided. */
  sourceField: string;
  /** Whether the slug is required. Defaults to `false`. */
  required?: boolean;
  /** The maximum length of the slug. Defaults to no limit. */
  maxLength?: number;
  /**
   * Refuse a slug whose first segment is a locale code, which the site would
   * read as a language prefix. Defaults to `false`.
   */
  notLocale?: boolean;
}) => Field;

/** The name of the slug field */
export const slugName = 'slug' as const;

/**
 * Adds an indexed slug field in the main column.
 *
 * Makes a slug text from the provided source field when a slug value is not provided.
 *
 * Also assures that the slug is unique across the collection and tenant.
 */
export const slugField: Slug = ({
  sourceField,
  required = false,
  maxLength,
  notLocale = false
}) => {
  const field: TextField = {
    name: slugName,
    type: 'text',
    index: true,
    required,
    maxLength,
    // Payload's own text checks (required, length) still run first
    ...(notLocale && {
      validate: (value, args) => {
        const valid = text(value, args);
        if (valid !== true || !value || !isLocaleSlug(value)) {
          return valid;
        }
        return customT(args.req.t)('validation:slugLocalePrefix', {
          locales: SITE_LOCALES.join(', ')
        });
      }
    }),
    label: { en: 'Slug', sv: 'Kortnamn' },
    admin: {
      description: {
        en: `Used for url paths. Will be automatically generated from ${sourceField} if left empty.`,
        sv: `Används för url-sökvägar. Genereras automatiskt från ${sourceField} om den lämnas tomt.`
      }
    },
    hooks: {
      beforeValidate: [formatSlug(sourceField), ensureUniqueSlug]
    }
  };

  return field;
};
