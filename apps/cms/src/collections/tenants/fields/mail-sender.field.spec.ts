import { vi } from 'vitest';
// The access lib pulls in ESM-only plugin code that the specs cannot load
vi.mock('@codeware/app-cms/util/access', () => ({
  systemUserAccess: () => false
}));

import {
  normalizeMailSenderValue,
  validateMailSenderAddress,
  validateMailSenderDomain,
  validateMailSenderName
} from './mail-sender.field';

type Options = Parameters<typeof validateMailSenderName>[1];

const run = (
  validate: typeof validateMailSenderName,
  value: string | null | undefined,
  siblingData: Record<string, unknown>
) =>
  validate(
    value as string,
    {
      req: { t: (key: string) => key },
      siblingData
    } as unknown as Options
  );

const own = { kind: 'own', domain: 'example.com' };

describe('mail sender validators', () => {
  describe('kind default', () => {
    const sibling = { kind: 'default' };

    it('accepts empty values', () => {
      expect(run(validateMailSenderName, '', sibling)).toBe(true);
      expect(run(validateMailSenderAddress, undefined, sibling)).toBe(true);
      expect(run(validateMailSenderDomain, null, sibling)).toBe(true);
    });

    it('ignores stored values that would be invalid', () => {
      expect(
        run(validateMailSenderAddress, 'nonsense', {
          ...sibling,
          domain: 'other.com'
        })
      ).toBe(true);
      expect(run(validateMailSenderDomain, 'not a domain', sibling)).toBe(true);
    });
  });

  describe('kind own', () => {
    it('requires name, address and domain', () => {
      expect(run(validateMailSenderName, '', own)).toBe(
        'validation:mailSenderRequired'
      );
      expect(run(validateMailSenderAddress, undefined, own)).toBe(
        'validation:mailSenderRequired'
      );
      expect(run(validateMailSenderDomain, ' ', own)).toBe(
        'validation:mailSenderRequired'
      );
    });

    it('accepts a name', () => {
      expect(run(validateMailSenderName, 'Codeware', own)).toBe(true);
    });

    it('accepts an address on the domain', () => {
      expect(run(validateMailSenderAddress, 'hello@example.com', own)).toBe(
        true
      );
    });

    it('refuses an address that is not an email', () => {
      expect(run(validateMailSenderAddress, 'hello.example.com', own)).toBe(
        'validation:mailSenderAddressInvalid'
      );
    });

    it('refuses an address on a different domain', () => {
      expect(run(validateMailSenderAddress, 'hello@other.com', own)).toBe(
        'validation:mailSenderAddressNotOnDomain'
      );
    });

    it('refuses an address on a subdomain', () => {
      expect(
        run(validateMailSenderAddress, 'hello@mail.example.com', own)
      ).toBe('validation:mailSenderAddressNotOnDomain');
    });

    it('matches the domain case-insensitively', () => {
      expect(run(validateMailSenderAddress, 'Hello@Example.COM', own)).toBe(
        true
      );
      expect(
        run(validateMailSenderAddress, 'hello@example.com', {
          kind: 'own',
          domain: 'EXAMPLE.com'
        })
      ).toBe(true);
    });

    it('accepts a plain domain and refuses other shapes', () => {
      expect(run(validateMailSenderDomain, 'example.com', own)).toBe(true);
      expect(run(validateMailSenderDomain, 'mail.example.se', own)).toBe(true);
      expect(run(validateMailSenderDomain, 'https://example.com', own)).toBe(
        'validation:mailSenderDomainInvalid'
      );
      expect(run(validateMailSenderDomain, 'hello@example.com', own)).toBe(
        'validation:mailSenderDomainInvalid'
      );
      expect(run(validateMailSenderDomain, 'localhost', own)).toBe(
        'validation:mailSenderDomainInvalid'
      );
    });
  });

  describe('normalizeMailSenderValue', () => {
    const normalize = (value: unknown) =>
      normalizeMailSenderValue({ value } as Parameters<
        typeof normalizeMailSenderValue
      >[0]);

    it('lowercases and trims text', () => {
      expect(normalize('  Example.COM ')).toBe('example.com');
    });

    it('leaves non-text alone', () => {
      expect(normalize(undefined)).toBeUndefined();
    });
  });
});
