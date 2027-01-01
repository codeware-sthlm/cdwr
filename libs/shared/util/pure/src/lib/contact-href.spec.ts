import { describe, expect, it } from 'vitest';

import { mailtoHref, telHref } from './contact-href';

describe('telHref', () => {
  it.each([
    ['plain Swedish', '070-123 45 67', 'tel:0701234567'],
    ['Swedish landline', '08-123 45 67', 'tel:081234567'],
    ['international with spaces', '+46 70 123 45 67', 'tel:+46701234567'],
    ['(0) trunk marker', '+46 (0)70 123 45 67', 'tel:+46701234567'],
    ['dots and slashes', '070.123/45.67', 'tel:0701234567'],
    ['parentheses', '(08) 123 456', 'tel:08123456'],
    ['extension text', '08-123 45 67 ankn. 12', 'tel:081234567'],
    ['surrounding whitespace', '  070 123 45 67  ', 'tel:0701234567'],
    ['plus only at the start', '+46 70+123', 'tel:+4670123']
  ])('%s', (_name, raw, expected) => {
    expect(telHref(raw)).toBe(expected);
  });

  it.each([
    ['whitespace only', '   '],
    ['empty', ''],
    ['no digits', 'ring oss'],
    ['plus only', '+']
  ])('returns null for %s', (_name, raw) => {
    expect(telHref(raw)).toBeNull();
  });
});

describe('mailtoHref', () => {
  it.each([
    ['plain', 'anna@example.com', 'mailto:anna@example.com'],
    ['trimmed', ' anna@example.com ', 'mailto:anna@example.com'],
    ['plus tag', 'anna+tour@example.com', 'mailto:anna%2Btour@example.com'],
    ['query and fragment', 'a?b#c@example.com', 'mailto:a%3Fb%23c@example.com'],
    [
      'ampersand and percent',
      'a&b%c@example.com',
      'mailto:a%26b%25c@example.com'
    ]
  ])('%s', (_name, address, expected) => {
    expect(mailtoHref(address)).toBe(expected);
  });
});
