import { resetHumanCheckRateLimitCache } from '@codeware/app-cms/data-access';
import type { CollectionAfterChangeHook } from 'payload';

/**
 * Apply a changed limit at once on this app; tenant apps follow within the
 * cache's 30 s.
 */
export const resetHumanCheckRateLimit: CollectionAfterChangeHook = ({
  doc
}) => {
  resetHumanCheckRateLimitCache();

  return doc;
};
