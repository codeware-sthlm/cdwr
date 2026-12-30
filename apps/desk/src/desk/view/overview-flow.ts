import type { FlowSegmentRow } from '../../supabase';
import { DAY_MS, HOUR_MS } from '../format';
import { type Model, agentState } from '../model';
import { openApply } from '../parsers';
import type { DeskData, QueueTab, RefineFilter } from '../state';

import { deckFromData } from './deck';
import { dayStart } from './flow';
import { refinementView } from './refinement';

// The Overview's In flight and Decide sections: where the tickets stand between ready and done, and
// what waits for a decision. Pure; the page draws them. A source not loaded gives null, never a zero.

/** The pages and Queue tabs a section opens */
export type FlowTarget =
  | { page: 'queue'; tab: QueueTab }
  | { page: 'activity' }
  | { page: 'cinema' }
  | { page: 'refinement' };

// ---------- In flight ----------

export const STAGES = [
  'ready',
  'planned',
  'working',
  'review',
  'merging',
  'applying',
  'verifying',
  'done-today'
] as const;

export type Stage = (typeof STAGES)[number];

type OpenStage = Exclude<Stage, 'done-today'>;

/** What a stage's tile is called and where it opens */
export const STAGE_TARGET = {
  ready: { title: 'Ready', link: { page: 'queue', tab: 'table' } },
  planned: { title: 'Planned', link: { page: 'queue', tab: 'table' } },
  working: { title: 'Working', link: { page: 'queue', tab: 'table' } },
  review: { title: 'Review', link: { page: 'queue', tab: 'prs' } },
  merging: { title: 'Merging', link: { page: 'queue', tab: 'prs' } },
  applying: { title: 'Applying', link: { page: 'queue', tab: 'handoffs' } },
  verifying: { title: 'Verifying', link: { page: 'queue', tab: 'handoffs' } },
  'done-today': { title: 'Done today', link: { page: 'activity' } }
} as const satisfies Record<Stage, { title: string; link: FlowTarget }>;

/** How long the oldest ticket may sit in a stage before it warns, in hours */
export const STAGE_LIMIT_H: Record<OpenStage, number> = {
  ready: 24,
  planned: 12,
  working: 3,
  review: 24,
  merging: 1,
  applying: 2,
  verifying: 24
};

/** The `flow_segments` phase a stage's stay is recorded as; none for a stage the table does not time */
const SEGMENT_PHASE: Record<OpenStage, FlowSegmentRow['phase'] | null> = {
  ready: 'queued',
  planned: 'planned',
  working: 'working',
  review: 'review',
  merging: 'merging',
  applying: null,
  verifying: null
};

/** Tickets shown by id before the rest count as `more` */
const IDS_SHOWN = 2;

export type FlightStage = {
  stage: Stage;
  title: string;
  /** Tickets in the stage; null for Done today while the flow is not loaded */
  count: number | null;
  /** At most IDS_SHOWN tickets, the longest in the stage first */
  ids: string[];
  /** Tickets beyond `ids` */
  more: number;
  /** How long the oldest ticket has been there, in ms; null without a timed stay */
  oldestMs: number | null;
  /** The oldest ticket has passed the stage's limit */
  warn: boolean;
  link: FlowTarget;
};

/** The stages the watch says a ticket's PR has left the review for */
const PAST_REVIEW = new Set(['queued', 'merged', 'closed']);

/** How long each ticket has been in its open `phase` stay, in ms */
const openAges = (
  segments: readonly FlowSegmentRow[],
  phase: FlowSegmentRow['phase'],
  now: number
): Map<string, number> => {
  const ages = new Map<string, number>();
  for (const s of segments) {
    if (s.phase !== phase || s.ended_at !== null) continue;
    const age = now - Date.parse(s.started_at);
    if (Number.isNaN(age)) continue;
    ages.set(s.ticket, Math.max(ages.get(s.ticket) ?? 0, age));
  }
  return ages;
};

/** The stage's tickets as the queue holds them now */
const ticketsOf = (
  m: Pick<Model, 'all' | 'watch' | 'apply' | 'next'>
): Record<OpenStage, string[]> => {
  const byState = (state: string, leftReview = false): string[] =>
    m.all
      .filter(
        (i) =>
          agentState(i) === state &&
          // A merged ticket can still carry agent:review
          !(leftReview && PAST_REVIEW.has(m.watch.get(i.id)?.entry.state ?? ''))
      )
      .map((i) => i.id);
  return {
    ready: byState('ready'),
    planned: byState('planned'),
    working: byState('working'),
    review: byState('review', true),
    merging: [...m.watch]
      .filter(([, w]) => w.entry.state === 'queued')
      .map(([ticket]) => ticket),
    applying: [...m.apply]
      .filter(([, items]) => openApply(items).length > 0)
      .map(([ticket]) => ticket),
    verifying: m.next
      .filter((x) => x.reason === 'merge checks')
      .map((x) => x.ticket)
  };
};

/**
 * The stages a ticket passes between ready and done, with how many are in each and how long the oldest
 * has waited. Null while the queue is not loaded. Without the flow's segments no age is known and Done
 * today has no count
 */
export const inFlight = (
  m: Pick<Model, 'all' | 'watch' | 'apply' | 'next' | 'runs'>,
  segments: readonly FlowSegmentRow[] | null,
  now: Date
): FlightStage[] | null => {
  if (m.runs === null) return null;
  const t = now.getTime();
  const tickets = ticketsOf(m);
  return STAGES.map((stage): FlightStage => {
    const { title, link } = STAGE_TARGET[stage];
    if (stage === 'done-today') {
      const from = dayStart(t);
      const to = dayStart(t, -1);
      const done = new Set(
        (segments ?? [])
          .filter((s) => {
            const at = Date.parse(s.started_at);
            return s.phase === 'done' && at >= from && at < to;
          })
          .map((s) => s.ticket)
      );
      return {
        stage,
        title,
        count: segments === null ? null : done.size,
        ids: [...done].slice(0, IDS_SHOWN),
        more: Math.max(0, done.size - IDS_SHOWN),
        oldestMs: null,
        warn: false,
        link
      };
    }
    const phase = SEGMENT_PHASE[stage];
    const ages =
      segments === null || phase === null
        ? new Map<string, number>()
        : openAges(segments, phase, t);
    const own = tickets[stage];
    const known = own.flatMap((id) => ages.get(id) ?? []);
    const oldestMs = known.length ? Math.max(...known) : null;
    const ids = [...own].sort(
      (a, b) => (ages.get(b) ?? -1) - (ages.get(a) ?? -1)
    );
    return {
      stage,
      title,
      count: own.length,
      ids: ids.slice(0, IDS_SHOWN),
      more: Math.max(0, own.length - IDS_SHOWN),
      oldestMs,
      warn: oldestMs !== null && oldestMs > STAGE_LIMIT_H[stage] * HOUR_MS,
      link
    };
  });
};

// ---------- Decide ----------

export const DECIDES = ['not-ready', 'cinema', 'refinement'] as const;

export type DecideKey = (typeof DECIDES)[number];

/** What a Decide row is called and where it opens; the chat's cards are left out on purpose */
export const DECIDE_TARGET = {
  'not-ready': {
    title: 'Not ready',
    link: { page: 'queue', tab: 'not-ready' }
  },
  cinema: { title: 'Cinema', link: { page: 'cinema' } },
  refinement: { title: 'Refinement', link: { page: 'refinement' } }
} as const satisfies Record<DecideKey, { title: string; link: FlowTarget }>;

export type DecideRow = {
  key: DecideKey;
  title: string;
  /** What waits for a decision; null while its source is not loaded */
  count: number | null;
  /** Not ready only: cards whose title or description changed in the last 24 hours; null elsewhere or unloaded */
  changed: number | null;
  link: FlowTarget;
};

const ALL_PROPOSALS: RefineFilter = { proposalsOnly: false, project: 'all' };

/** The decisions that wait, in the order of DECIDES */
export const decideCounts = (
  m: Pick<Model, 'v' | 'notReady' | 'watch' | 'sentry' | 'ideasPending'>,
  data: Pick<
    DeskData,
    'deck' | 'ideas' | 'refinement' | 'reviews' | 'dismissals'
  >,
  now: Date
): DecideRow[] => {
  const t = now.getTime();
  // The deck's pile and put-off rows are part of what the cards leave out
  const deckLoaded = m.v !== null && data.deck !== null;
  const cards = deckLoaded
    ? deckFromData(m, data, ALL_PROPOSALS, now).cards
    : [];
  const changed = cards.filter((c) => {
    const at = Date.parse(c.changedAt ?? '');
    return !Number.isNaN(at) && at <= t && t - at < DAY_MS;
  }).length;
  const rows: Record<DecideKey, Pick<DecideRow, 'count' | 'changed'>> = {
    'not-ready': {
      count: deckLoaded ? cards.length : null,
      changed: deckLoaded ? changed : null
    },
    cinema: {
      count: data.ideas === null ? null : m.ideasPending.length,
      changed: null
    },
    refinement: {
      count:
        data.refinement === null
          ? null
          : (refinementView(
              data.refinement,
              data.dismissals,
              ALL_PROPOSALS,
              now
            )?.run?.open ?? 0),
      changed: null
    }
  };
  return DECIDES.map((key) => ({
    key,
    ...DECIDE_TARGET[key],
    ...rows[key]
  }));
};
