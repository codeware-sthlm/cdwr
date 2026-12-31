import type { TourSignupItem } from './types';

/**
 * The addresses of the guests holding a seat, for pasting into a mail client.
 *
 * Anonymized rows and blank addresses are left out. A guest who booked twice
 * appears once, in the first spelling.
 *
 * @param booked - The booked signups, in the booked list's order
 */
/** True for a booked row the copy can't reach: anonymized or blank */
const hasNoAddress = (row: TourSignupItem): boolean =>
  row.anonymized || !row.email.trim();

export function bookedEmails(
  booked: ReadonlyArray<TourSignupItem>
): Array<string> {
  const seen = new Set<string>();
  const emails: Array<string> = [];

  for (const row of booked) {
    if (hasNoAddress(row)) {
      continue;
    }

    const email = row.email.trim();
    const key = email.toLowerCase();
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    emails.push(email);
  }

  return emails;
}

/**
 * How many guests holding a seat the copy leaves out for want of an address,
 * so the guide knows to reach them another way.
 *
 * @param booked - The booked signups
 */
export function bookedWithoutEmail(
  booked: ReadonlyArray<TourSignupItem>
): number {
  return booked.filter(hasNoAddress).length;
}
