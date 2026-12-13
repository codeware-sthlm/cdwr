import type { TextField } from 'payload';
import { describe, expect, it } from 'vitest';

import { slugField } from './slug.field';

describe('slugField', () => {
  it('sits in the main column', () => {
    const field = slugField({ sourceField: 'name' }) as TextField;
    expect(field.admin?.position).toBeUndefined();
  });

  describe('notLocale', () => {
    const validate = (value: string | null | undefined) => {
      const field = slugField({
        sourceField: 'name',
        notLocale: true
      }) as TextField;
      const args = {
        req: { t: (key: string) => key, payload: { config: {} } },
        required: false
      } as unknown as Parameters<NonNullable<TextField['validate']>>[1];
      return field.validate?.(value, args);
    };

    it('is off by default', () => {
      const field = slugField({ sourceField: 'name' }) as TextField;
      expect(field.validate).toBeUndefined();
    });

    it.each(['sv', 'en/about', 'sv/x'])('refuses %s', (slug) => {
      expect(validate(slug)).toBe('validation:slugLocalePrefix');
    });

    it.each(['about', 'svenska', 'about/sv', '', null, undefined])(
      'accepts %s',
      (slug) => {
        expect(validate(slug)).toBe(true);
      }
    );
  });
});
