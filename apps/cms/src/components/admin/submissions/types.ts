import type { ResolvedSubmissionField } from '@codeware/shared/util/payload-utils';

import type { NotificationIssue } from './notification-issue';
import type { ShowFilter } from './show-filter';

/** One submission, flattened for display. */
export type SubmissionListItem = {
  id: number;
  /** Both null when the parent form is gone; the client labels that case */
  formId: number | null;
  formTitle: string | null;
  /** ISO timestamp the submission was received */
  receivedAt: string;
  read: boolean;
  /** What went wrong with this submission's notification email, if anything */
  notificationIssue?: NotificationIssue;
  /** Values in the parent form's field order, labelled by it */
  fields: Array<ResolvedSubmissionField>;
};

/** A form offered in the list view's filter. */
export type SubmissionFormOption = {
  id: number;
  title: string;
};

/** Filters the list view reads from, and writes back to, the URL. */
export type SubmissionsFilter = {
  /** Selected form id, or null for "all forms" */
  formId: number | null;
  show: ShowFilter;
  page: number;
};

/**
 * Submission counts per show option, ignoring the show filter itself.
 * `null` when a count could not be read.
 */
export type SubmissionCounts = Record<ShowFilter, number | null>;
