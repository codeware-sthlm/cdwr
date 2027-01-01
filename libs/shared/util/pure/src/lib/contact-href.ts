/**
 * A `tel:` link for a phone number as an editor typed it, or null when nothing
 * dialable is left.
 *
 * Keeps a leading `+` and the digits. The number is cut at the first letter,
 * so an extension note ("ankn. 12") never ends up dialled as part of it. The
 * `(0)` trunk marker of an international number is dropped.
 */
export const telHref = (raw: string): string | null => {
  const number = raw.trim().replace(/\p{L}.*$/u, '');
  const international = number.startsWith('+');
  const digits = (
    international ? number.replace(/\(0\)/g, '') : number
  ).replace(/\D/g, '');

  return digits ? `tel:${international ? '+' : ''}${digits}` : null;
};

/**
 * A `mailto:` link for an address. The address is percent-encoded so `?`, `#`,
 * `&` and `%` cannot start a query or fragment; `@` stays as it is.
 */
export const mailtoHref = (address: string): string =>
  `mailto:${encodeURIComponent(address.trim()).replace(/%40/g, '@')}`;
