import type { SendEmailOptions } from 'payload';

/**
 * Every address in whatever shape nodemailer was handed: nested lists and
 * groups included. Iterative and cycle-safe, so a hostile shape can never
 * throw here and hide the failure being reported.
 */
export const listRecipients = (to: SendEmailOptions['to']): string[] => {
  const addresses: string[] = [];
  const seen = new Set<object>();
  const pending: SendEmailOptions['to'][] = [to];

  // Pushed in reverse so the stack pops them in their original order
  const pushAll = (entries: readonly SendEmailOptions['to'][]) => {
    for (let i = entries.length - 1; i >= 0; i--) {
      pending.push(entries[i]);
    }
  };

  while (pending.length > 0) {
    const entry = pending.pop();
    if (!entry) {
      continue;
    }
    if (typeof entry === 'string') {
      addresses.push(entry);
      continue;
    }
    if (seen.has(entry)) {
      continue;
    }
    seen.add(entry);
    if (Array.isArray(entry)) {
      pushAll(entry);
      continue;
    }
    if (entry.address) {
      addresses.push(entry.address);
    }
    if (entry.group) {
      pushAll(entry.group);
    }
  }

  return addresses;
};
