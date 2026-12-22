import type { DataFailure } from '../data';

import { RETRACT } from './constants';

/** The prefix of an error key whose failure the pane shows */
const PANE_ERROR = 'note:';

// The banner under the header: what is wrong with the sources, or that settings are missing

export type Notice =
  { hidden: true } | { hidden: false; severe: boolean; text: string };

const SUPABASE_ERRORS: readonly string[] = [
  'runs',
  'usage',
  'activity',
  'hostMetrics',
  'planUsage',
  'usageHours',
  'githubEvents',
  'deployRuns',
  'sessions',
  'deskCommands',
  'snoozes',
  'reviews',
  'dismissals',
  'gapDismissals',
  'deskMarks',
  'chatThreads',
  'tenants',
  'notices',
  'guard',
  'suggestionCards',
  'refinement'
];

/** The sentence for a failure of the source behind `key` */
export const errorCopy = (e: DataFailure, key: string): string => {
  const source = SUPABASE_ERRORS.includes(key) ? 'Supabase' : 'Linear';
  switch (e.code) {
    case 'unauthorized':
      return source === 'Supabase'
        ? 'Supabase rejected the anon key. Check it in Settings.'
        : 'Linear rejected the API key. Check it in Settings.';
    case 'network':
      return (
        "Can't reach " +
        source +
        '. Showing the last data; it refreshes when the connection is back.'
      );
    case 'bad_response':
      return "Got an answer that couldn't be read.";
    case 'needs_reauth':
      return 'Linear needs reconnecting. Check the key in Settings, then refresh.';
    case 'server_not_connected':
    case 'selection_required':
      return "Linear isn't connected for you. Add the key in Settings, then refresh.";
    case 'not_in_manifest':
    case 'consent_required':
      return 'Linear is turned off for this page. Check the key in Settings.';
    case 'blocked_by_policy':
    case 'approval_required':
      return "Your organization's policy blocks this page from reading Linear.";
    case 'server_unavailable':
    case 'rate_limited':
      return (
        source + " didn't answer. Showing the last data; refresh to try again."
      );
    case 'tool_error':
      return (
        source + ' refused the request: ' + (e.message || 'no reason given')
      );
    default:
      return (
        "Couldn't load from " + source + ': ' + (e.message || 'unknown error')
      );
  }
};

/** `connected` is whether the data adapter has been started with settings */
export const notice = (
  allErrors: ReadonlyMap<string, DataFailure>,
  connected: boolean,
  refusedHost: string | null = null
): Notice => {
  if (!connected)
    return { hidden: false, severe: false, text: 'Waiting for settings.' };
  // A failed note read is the pane's to show, not the page's
  const errors = [...allErrors].filter(([key]) => !key.startsWith(PANE_ERROR));
  if (!errors.length && !refusedHost) return { hidden: true };
  const sentences = [...new Set(errors.map(([key, e]) => errorCopy(e, key)))];
  if (refusedHost)
    sentences.push(`The desk app can't open links to ${refusedHost}.`);
  return {
    hidden: false,
    severe: errors.some(([, e]) => RETRACT.includes(e.code)),
    text: sentences.join(' ')
  };
};
