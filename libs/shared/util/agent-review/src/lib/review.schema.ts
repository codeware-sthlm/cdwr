import { z } from 'zod';

const text = z.string().min(1);
const ticket = z.string().regex(/^COD-\d+$/);
/** A finding about the flow, not a ticket, carries this in place of a ticket */
export const FLOW_TICKET = 'flow';
const findingTicket = z.string().regex(/^(COD-\d+|flow)$/);
const evidence = z.array(text);

const actionSchema = z.object({ ticket, action: text, why: text, evidence });

const severity = z.enum(['blocks', 'note']);

const findingSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+:(COD-\d+|flow):[0-9a-f]{8}$/),
    ticket: findingTicket,
    kind: text,
    /** What the finding is about, as `findingId` keyed it; absent on older rows */
    key: text.optional(),
    severity,
    evidence,
    fix: text
  })
  // The id's middle part is the ticket it belongs to
  .refine((f) => f.id.split(':')[1] === f.ticket, {
    message: 'id must carry the same ticket',
    path: ['id']
  });

/** Lowercase, runs of other characters become one dash */
const slugKind = (kind: string) =>
  kind
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** A key shared by every finding of a kind and ticket would merge them, so it must name a subject */
const subject = text.refine((key) => key.trim() !== '' && key.trim() !== '-', {
  message: 'key must name a specific subject'
});

/** A finding as the review run writes it: no id, the check derives it */
const fileFindingSchema = z
  .object({
    ticket: findingTicket,
    kind: text.transform(slugKind).pipe(text),
    key: subject,
    severity,
    evidence,
    fix: text
  })
  // The ticket decides: a flow finding gets the flow kind, a COD ticket keeps its kind
  .transform((f) =>
    f.ticket === FLOW_TICKET ? { ...f, kind: FLOW_TICKET } : f
  );

const staleSchema = z.object({ ticket, why: text, evidence });

const suggestionSchema = z.object({ ticket, why: text });

// The skill lists at most 7 actions
const actionsSchema = z.array(actionSchema).max(7);

/** One stored finding; the desk reads them one by one */
export const reviewFindingSchema = findingSchema;

/** What a review run hands the desk: a brief and what needs attention */
export const reviewSchema = z.object({
  brief: text,
  actions: actionsSchema,
  findings: z.array(findingSchema),
  stale: z.array(staleSchema),
  suggestions: z.array(suggestionSchema).max(3)
});

/** What the review run writes to its file: findings carry no id */
export const reviewFileSchema = z.object({
  brief: text,
  actions: actionsSchema,
  // The skill writes at most 2 flow findings
  findings: z
    .array(fileFindingSchema)
    .refine(
      (findings) =>
        findings.filter((f) => f.ticket === FLOW_TICKET).length <= 2,
      { message: 'at most 2 flow findings' }
    ),
  stale: z.array(staleSchema),
  suggestions: z.array(suggestionSchema).max(3)
});

/** One thing the queue did on its own, as an own_actions row; the review lists them by code */
const ownItemSchema = z.object({
  at: z.string(),
  kind: z.enum(['merge', 'deploy', 'apply', 'self-deploy']),
  ticket: z.string().nullable(),
  pr: z.number().int().nullable(),
  title: z.string().nullable(),
  target: z.string().nullable(),
  result: text,
  reason: z.string().nullable()
});

/** The own_actions rows received after `since`, up to `until`: the next review starts there */
export const reviewOwnSchema = z.object({
  since: z.string(),
  until: z.string(),
  items: z.array(ownItemSchema)
});

/** The top of the stored sweep's priority index, as the scheduler hands it to the review and its check */
export const reviewIndexSchema = z.object({
  at: z.string(),
  tickets: z.array(z.object({ ticket, title: z.string(), score: z.number() }))
});

/** Results that went wrong or wait on Håkan; the desk marks them and the notice names them */
export const OWN_TROUBLE = [
  'left-queue',
  'held',
  'refused',
  'failure',
  'skipped',
  'unknown',
  'rolled-back',
  'stuck'
];

export type Review = z.infer<typeof reviewSchema>;
export type ReviewOwn = z.infer<typeof reviewOwnSchema>;
export type ReviewIndex = z.infer<typeof reviewIndexSchema>;
export type ReviewOwnItem = z.infer<typeof ownItemSchema>;
export type ReviewFile = z.infer<typeof reviewFileSchema>;
export type ReviewAction = z.infer<typeof actionSchema>;
export type ReviewFinding = z.infer<typeof findingSchema>;
export type ReviewStale = z.infer<typeof staleSchema>;
export type ReviewSuggestion = z.infer<typeof suggestionSchema>;

/** `<kind slug>:<ticket>:<8 hex>`, stable for the same finding; pure JS since the desk runs in the browser */
export const findingId = (kind: string, ticketId: string, body: string) => {
  const slug = slugKind(kind);
  // FNV-1a, 32 bit
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(`${kind}|${ticketId}|${body}`)) {
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  }
  return `${slug}:${ticketId}:${hash.toString(16).padStart(8, '0')}`;
};

/** The stored review: each finding gets its id from kind, ticket and key; a repeated id is dropped, the first wins */
export const toReview = (file: ReviewFile): Review => {
  const seen = new Set<string>();
  const findings: ReviewFinding[] = [];
  for (const finding of file.findings) {
    const id = findingId(finding.kind, finding.ticket, finding.key);
    if (seen.has(id)) continue;
    seen.add(id);
    findings.push({ id, ...finding });
  }
  return { ...file, findings };
};
