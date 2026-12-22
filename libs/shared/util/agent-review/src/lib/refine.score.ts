import type {
  IndexParts,
  IndexRow,
  RefineRead,
  RefineTicket,
  Size,
  Validity
} from './refine.schema';

/** Points by Linear priority: none, Urgent, High, Medium, Low */
const PRIORITY_POINTS = [0, 30, 22, 14, 6];
const PRIORITY_NAMES = ['none', 'Urgent', 'High', 'Medium', 'Low'];

const BLOCK_POINTS = 7;
const BLOCKS_MAX = 20;
const SENTRY_POINTS = 10;
const TENANT_POINTS = 10;
export const PROJECT_POINTS = { started: 15, other: 5 } as const;
export const SIZE_POINTS: Record<Size, number> = {
  small: 15,
  medium: 8,
  large: 0
};

/** The most points each part gives; validity is a multiplier, not a part */
export const PART_CAPS = {
  priority: Math.max(...PRIORITY_POINTS),
  blocks: BLOCKS_MAX,
  impact: SENTRY_POINTS + TENANT_POINTS,
  project: Math.max(...Object.values(PROJECT_POINTS)),
  size: Math.max(...Object.values(SIZE_POINTS))
} satisfies Record<Exclude<keyof IndexParts, 'validity'>, number>;
/** In tenths, so the score rounds without float error */
export const VALIDITY_TENTHS: Record<Validity, number> = {
  valid: 10,
  unsure: 7,
  obsolete: 4
};

export const validityMultiplier = (validity: Validity): number =>
  VALIDITY_TENTHS[validity] / 10;

/** A multiplier as it reads on a page: `×1.0`, `×0.7` */
export const multiplierText = (multiplier: number): string =>
  `×${multiplier.toFixed(1)}`;

/** What a run judged on a ticket, as it reads or as a stored row keeps it */
type Judged = Pick<IndexParts, 'impact' | 'size' | 'validity'>;

const judgedFromRead = (read: RefineRead): Judged => ({
  impact: {
    points:
      (read.impact.sentry ? SENTRY_POINTS : 0) +
      (read.impact.tenantFacing ? TENANT_POINTS : 0),
    sentry: read.impact.sentry,
    tenantFacing: read.impact.tenantFacing,
    evidence: read.impact.evidence
  },
  size: {
    points: SIZE_POINTS[read.size.value],
    value: read.size.value,
    evidence: read.size.evidence
  },
  validity: {
    multiplier: validityMultiplier(read.validity.value),
    value: read.validity.value,
    evidence: read.validity.evidence
  }
});

/** A ticket never read: no impact, size as medium, valid; the row says it is not judged */
const UNJUDGED: Judged = {
  impact: { points: 0, sentry: false, tenantFacing: false, evidence: [] },
  size: { points: SIZE_POINTS.medium, value: 'medium', evidence: [] },
  validity: { multiplier: 1, value: 'valid', evidence: [] }
};

/** The parts nobody judges, from the bulk read */
const factParts = (
  ticket: RefineTicket
): Pick<IndexParts, 'priority' | 'blocks' | 'project'> => ({
  priority: {
    points: PRIORITY_POINTS[ticket.priority] ?? 0,
    evidence: [`Linear priority ${PRIORITY_NAMES[ticket.priority] ?? 'none'}`]
  },
  blocks: {
    points: Math.min(BLOCKS_MAX, BLOCK_POINTS * ticket.blocks),
    evidence: [
      `blocks ${ticket.blocks} open ticket${ticket.blocks === 1 ? '' : 's'}`
    ]
  },
  project: {
    points: ticket.project === null ? 0 : PROJECT_POINTS[ticket.project],
    evidence: [
      ticket.project === null
        ? 'no project'
        : ticket.project === 'started'
          ? 'in a started project'
          : 'in an open project'
    ]
  }
});

/** 0–100 from the parts, times validity, rounded to a whole number */
export const scoreOf = (parts: IndexParts): number => {
  const sum =
    parts.priority.points +
    parts.blocks.points +
    parts.impact.points +
    parts.project.points +
    parts.size.points;
  return Math.round((sum * VALIDITY_TENTHS[parts.validity.value]) / 10);
};

/**
 * One index row for every open ticket. A ticket read this run gets new judged parts and
 * `refined_at` = `at`; any other keeps the judged parts and `refined_at` of its previous row,
 * so the same inputs give the same score.
 */
export const toIndex = (input: {
  tickets: RefineTicket[];
  read: RefineRead[];
  previous: IndexRow[];
  at: string;
}): IndexRow[] => {
  const read = new Map(input.read.map((r) => [r.ticket, r]));
  const previous = new Map(input.previous.map((row) => [row.ticket, row]));
  return input.tickets.map((ticket) => {
    const now = read.get(ticket.ticket);
    const before = previous.get(ticket.ticket);
    const judged: Judged = now
      ? judgedFromRead(now)
      : before
        ? // Points from the stored values, so a change of weights reaches every row
          judgedFromRead({
            ticket: ticket.ticket,
            impact: before.parts.impact,
            size: before.parts.size,
            validity: before.parts.validity
          })
        : UNJUDGED;
    const parts: IndexParts = { ...factParts(ticket), ...judged };
    return {
      ticket: ticket.ticket,
      title: ticket.title,
      score: scoreOf(parts),
      previous_score: before?.score ?? null,
      parts,
      judged: now !== undefined || (before?.judged ?? false),
      refined_at: now ? input.at : (before?.refined_at ?? null)
    };
  });
};
