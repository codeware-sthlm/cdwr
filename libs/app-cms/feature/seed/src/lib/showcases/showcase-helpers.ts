import type { NavigationItemDefinition } from '@codeware/shared/util/seed';

import type { StarterPrivacyFacts } from '../starters/starter-types';

/** An ISO date the given number of days before `now` */
export const daysAgo = (now: Date, days: number): string =>
  new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

/** A navigation item that points at a page by its slug */
export const pageLink = (lookupSlug: string): NavigationItemDefinition => ({
  reference: { relationTo: 'pages', lookupSlug }
});

// What the cms does for every tenant it serves, as for kajstroberg.se: form
// mail through SendGrid and error reports to Sentry in the EU. Statistics
// depend on how the showcase is provisioned, which states none yet
export const privacyFacts: StarterPrivacyFacts = {
  tourSignups: false,
  tourRetentionDays: 365,
  formsRetentionDays: 365,
  humanCheck: false,
  sendgrid: true,
  errorMonitoring: true,
  errorMonitoringEu: true,
  analytics: false
};
