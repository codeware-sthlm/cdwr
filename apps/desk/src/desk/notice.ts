import type { DataFailure } from '../data';
import type { Payloads } from '../supabase';

import { RETRACT } from './constants';
import { hhmm } from './format';

/** The prefix of an error key whose failure the pane shows */
const PANE_ERROR = 'note:';

// The banner under the header: what is wrong with the sources, or that settings are missing

export type Notice =
  | { hidden: true }
  | {
      hidden: false;
      severe: boolean;
      text: string;
      /** A read again can clear it: the banner offers Try again */
      retry: boolean;
    };

/** The failures a read again can clear; the others wait for a change in Settings */
const RETRYABLE = [
  'needs_reauth',
  'server_not_connected',
  'selection_required',
  'server_unavailable',
  'rate_limited',
  'network'
];

/** Every Supabase request, each with how its panel is named in a sentence */
const SUPABASE_PANELS = {
  runs: 'runs',
  usage: 'usage',
  activity: 'activity',
  hostMetrics: 'host metrics',
  planUsage: 'plan usage',
  usageHours: 'usage hours',
  githubEvents: 'GitHub events',
  deployRuns: 'deploy runs',
  deployAppResults: 'deploy results',
  sessions: 'sessions',
  flow: 'Flow',
  deskCommands: 'desk commands',
  snoozes: 'snoozes',
  reviews: 'reviews',
  dismissals: 'dismissals',
  gapDismissals: 'gap dismissals',
  deskMarks: 'desk marks',
  chatThreads: 'chat',
  tenants: 'tenants',
  notices: 'notices',
  guard: 'guard',
  suggestionCards: 'suggestion cards',
  refinement: 'Refinement',
  deck: 'Not ready deck'
} as const satisfies Record<keyof Payloads, string>;

const isSupabaseKey = (key: string): key is keyof typeof SUPABASE_PANELS =>
  Object.hasOwn(SUPABASE_PANELS, key);

const sourceOf = (key: string): 'Supabase' | 'Linear' =>
  isSupabaseKey(key) ? 'Supabase' : 'Linear';

/** `Refinement`, `Refinement and chat`, `runs, Refinement and chat` */
const listPanels = (names: string[]): string =>
  names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** One sentence for every denied read of the same source, so a revoke across tables says it once */
const deniedCopy = (source: string, keys: string[]): string => {
  const names = keys
    .filter((key) => sourceOf(key) === source)
    .map((key) => (isSupabaseKey(key) ? SUPABASE_PANELS[key] : key));
  return `${source} refused the ${listPanels(names)} ${names.length > 1 ? 'reads' : 'read'} (permission). The desk and the database may be out of step: reload the desk, or check that the latest migration is applied.`;
};

/** The sentence for a failure of the source behind `key`; `deniedKeys` are all the keys denied alongside it */
export const errorCopy = (
  e: DataFailure,
  key: string,
  deniedKeys: string[] = [key]
): string => {
  const source = sourceOf(key);
  switch (e.code) {
    case 'unauthorized':
      return source === 'Supabase'
        ? 'Supabase rejected the anon key. Check it in Settings.'
        : 'Linear rejected the API key. Check it in Settings.';
    case 'denied':
      return deniedCopy(source, deniedKeys);
    case 'network':
      return (
        "Can't reach " +
        source +
        '. Showing the last data; it refreshes when the connection is back.'
      );
    case 'bad_response':
      return "Got an answer that couldn't be read.";
    case 'needs_reauth':
      return 'Linear needs reconnecting. Check the key in Settings.';
    case 'server_not_connected':
    case 'selection_required':
      return "Linear isn't connected for you. Add the key in Settings.";
    case 'not_in_manifest':
    case 'consent_required':
      return 'Linear is turned off for this page. Check the key in Settings.';
    case 'blocked_by_policy':
    case 'approval_required':
      return "Your organization's policy blocks this page from reading Linear.";
    case 'server_unavailable':
      return source + " didn't answer. Showing the last data.";
    case 'rate_limited':
      return (
        source +
        ' is rate-limiting the desk. Showing the last data; it retries ' +
        (e.resetAt === undefined ? 'shortly.' : 'at ' + hhmm(e.resetAt) + '.')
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
    return {
      hidden: false,
      severe: false,
      text: 'Waiting for settings.',
      retry: false
    };
  // A failed note read is the pane's to show, not the page's
  const errors = [...allErrors].filter(([key]) => !key.startsWith(PANE_ERROR));
  if (!errors.length && !refusedHost) return { hidden: true };
  const denied = errors
    .filter(([, e]) => e.code === 'denied')
    .map(([key]) => key);
  const sentences = [
    ...new Set(errors.map(([key, e]) => errorCopy(e, key, denied)))
  ];
  if (refusedHost)
    sentences.push(`The desk app can't open links to ${refusedHost}.`);
  return {
    hidden: false,
    severe: errors.some(([, e]) => RETRACT.includes(e.code)),
    text: sentences.join(' '),
    retry: errors.some(([, e]) => RETRYABLE.includes(e.code))
  };
};
