import {
  type BundledStockMediaFile,
  type MediaDefinition,
  type NavigationItemDefinition,
  platform
} from '@codeware/shared/util/seed';

import type { StarterPrivacyFacts } from '../starters/starter-types';

/**
 * A stock photo as the site's own media, with the platform's alt text for it.
 * The apply uploads it from the bundled stock files, so production needs no
 * stock library
 */
export const stockPhoto = (
  filename: BundledStockMediaFile
): MediaDefinition => {
  const stock = platform.stockMedia.find((item) => item.filename === filename);
  if (!stock) {
    throw new Error(`The platform has no stock photo '${filename}'`);
  }
  return { filename, alt: stock.alt, external: true };
};

/** An ISO date the given number of days before `now` */
export const daysAgo = (now: Date, days: number): string =>
  new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

/** A navigation item that points at a page by its slug */
export const pageLink = (lookupSlug: string): NavigationItemDefinition => ({
  reference: { relationTo: 'pages', lookupSlug }
});

// What the cms does for every tenant it serves, as for kajstroberg.se: form
// mail through Brevo and error reports to Sentry in the EU. Statistics
// depend on how the showcase is provisioned, which states none yet
export const privacyFacts: StarterPrivacyFacts = {
  tourSignups: false,
  tourRetentionDays: 365,
  formsRetentionDays: 365,
  humanCheck: false,
  brevo: true,
  errorMonitoring: true,
  errorMonitoringEu: true,
  analytics: false
};
