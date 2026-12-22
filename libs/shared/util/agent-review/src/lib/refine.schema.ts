import { z } from 'zod';

import { findingId } from './review.schema';

const text = z.string().min(1);
const ticket = z.string().regex(/^COD-\d+$/);
const evidence = z.array(text).min(1);

/** The drift a weekly sweep can find on a ticket */
export const DRIFT_KINDS = [
  'duplicate',
  'superseded',
  'moved-code',
  'no-done',
  'too-large',
  'orphaned',
  'done-on-main'
] as const;

export const DRIFT_ACTIONS = [
  'merge',
  'cancel',
  'rewrite',
  'split',
  're-parent'
] as const;

export type DriftKind = (typeof DRIFT_KINDS)[number];
export type DriftAction = (typeof DRIFT_ACTIONS)[number];

/** The actions each kind allows */
export const KIND_ACTIONS: Record<DriftKind, readonly DriftAction[]> = {
  duplicate: ['merge'],
  superseded: ['cancel'],
  'done-on-main': ['cancel'],
  'moved-code': ['rewrite'],
  'no-done': ['rewrite'],
  'too-large': ['split'],
  orphaned: ['re-parent', 'cancel']
};

/** Actions that name another ticket: the one merged into, or the new parent */
const TARGETED: readonly DriftAction[] = ['merge', 're-parent'];

export const SIZES = ['small', 'medium', 'large'] as const;
export const VALIDITIES = ['valid', 'unsure', 'obsolete'] as const;

export type Size = (typeof SIZES)[number];
export type Validity = (typeof VALIDITIES)[number];

/** What the session judged on a ticket it read in depth, each part with its evidence */
const readSchema = z.object({
  ticket,
  impact: z.object({
    sentry: z.boolean(),
    tenantFacing: z.boolean(),
    evidence
  }),
  size: z.object({ value: z.enum(SIZES), evidence }),
  validity: z.object({ value: z.enum(VALIDITIES), evidence })
});

/** A drift finding as the sweep writes it: no id, the check derives it */
const fileProposalSchema = z
  .object({
    ticket,
    kind: z.enum(DRIFT_KINDS),
    /** What the finding is about; with kind and ticket it keys the id */
    key: text.refine((key) => key.trim() !== '-', {
      message: 'key must name a specific subject'
    }),
    evidence,
    action: z.enum(DRIFT_ACTIONS),
    /** The ticket merged into or the new parent; only for merge and re-parent */
    target: ticket.optional(),
    /** The change proposed, in one or two lines */
    summary: text
  })
  .refine((p) => KIND_ACTIONS[p.kind].includes(p.action), {
    message: 'action does not fit the kind',
    path: ['action']
  })
  .refine((p) => TARGETED.includes(p.action) === (p.target !== undefined), {
    message: 'merge and re-parent name a target, other actions none',
    path: ['target']
  })
  .refine((p) => p.target !== p.ticket, {
    message: 'target must be another ticket',
    path: ['target']
  });

/** A proposal as the refinements row keeps it: the sweep's, with the id the check derived */
export const refineProposalSchema = fileProposalSchema.and(
  z.object({ id: text })
);

/** What the weekly sweep writes to its file */
export const refineFileSchema = z
  .object({
    // The skill reads at most 50 tickets in depth per run
    read: z
      .array(readSchema)
      .max(50)
      .refine(
        (read) => new Set(read.map((r) => r.ticket)).size === read.length,
        { message: 'a ticket is read once' }
      ),
    proposals: z.array(fileProposalSchema)
  })
  // A proposal rests on a ticket the run read in depth
  .superRefine((file, ctx) => {
    const read = new Set(file.read.map((r) => r.ticket));
    file.proposals.forEach((p, i) => {
      if (!read.has(p.ticket)) {
        ctx.addIssue({
          code: 'custom',
          message: `${p.ticket} was not read`,
          path: ['proposals', i, 'ticket']
        });
      }
    });
  });

/** One open ticket as the scheduler's bulk read lists it: the facts nobody judges */
export const refineTicketSchema = z.object({
  ticket,
  title: text,
  /** Linear priority: 0 none, 1 Urgent, 2 High, 3 Medium, 4 Low */
  priority: z.number().int().min(0).max(4),
  /** Open tickets it blocks directly */
  blocks: z.number().int().nonnegative(),
  /** The state of its Linear project: started, any other open state, or no project */
  project: z.enum(['started', 'other']).nullable()
});

// The index is keyed by ticket, so a ticket is listed once
export const refineTicketsSchema = z
  .array(refineTicketSchema)
  .refine(
    (tickets) => new Set(tickets.map((t) => t.ticket)).size === tickets.length,
    { message: 'a ticket is listed once' }
  );

const partSchema = z.object({
  points: z.number(),
  evidence: z.array(z.string())
});

/** Every part of a ticket's score with its points and evidence; the judged ones keep their values */
export const indexPartsSchema = z.object({
  priority: partSchema,
  blocks: partSchema,
  impact: partSchema.extend({
    sentry: z.boolean(),
    tenantFacing: z.boolean()
  }),
  project: partSchema,
  size: partSchema.extend({ value: z.enum(SIZES) }),
  validity: z.object({
    multiplier: z.number(),
    value: z.enum(VALIDITIES),
    evidence: z.array(z.string())
  })
});

/** A ticket_index row; `updated_at` and the refinement that wrote it are the writer's */
export const indexRowSchema = z.object({
  ticket,
  title: z.string(),
  // The table's bounds, so a row read back never writes what it refuses
  score: z.number().int().min(0).max(100),
  previous_score: z.number().int().min(0).max(100).nullable(),
  parts: indexPartsSchema,
  /** False until a run read the ticket in depth: its judged parts are defaults */
  judged: z.boolean(),
  refined_at: z.iso.datetime({ offset: true }).nullable()
});

export const indexRowsSchema = z.array(indexRowSchema);

export type RefineFile = z.infer<typeof refineFileSchema>;
export type RefineRead = z.infer<typeof readSchema>;
export type RefineFileProposal = z.infer<typeof fileProposalSchema>;
export type RefineProposal = RefineFileProposal & { id: string };
export type RefineTicket = z.infer<typeof refineTicketSchema>;
export type IndexParts = z.infer<typeof indexPartsSchema>;
export type IndexRow = z.infer<typeof indexRowSchema>;

/** Each proposal gets its id from kind, ticket and key; a repeated id is dropped, the first wins */
export const toProposals = (file: RefineFile): RefineProposal[] => {
  const seen = new Set<string>();
  const proposals: RefineProposal[] = [];
  for (const proposal of file.proposals) {
    const id = findingId(proposal.kind, proposal.ticket, proposal.key);
    if (seen.has(id)) continue;
    seen.add(id);
    proposals.push({ id, ...proposal });
  }
  return proposals;
};
