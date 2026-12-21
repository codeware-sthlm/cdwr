import {
  DRIFT_ACTIONS,
  DRIFT_KINDS,
  type DriftAction,
  type DriftKind,
  KIND_ACTIONS,
  type RefineRead,
  indexRowsSchema,
  refineFileSchema,
  refineTicketsSchema,
  toProposals
} from './refine.schema';
import { toIndex } from './refine.score';
import { findingId } from './review.schema';

const read = (ticket = 'COD-1') => ({
  ticket,
  impact: { sentry: false, tenantFacing: true, evidence: ['Tenant page'] },
  size: { value: 'small' as const, evidence: ['One file'] },
  validity: { value: 'valid' as const, evidence: ['Code still there'] }
});

const proposal = (over: Record<string, unknown> = {}) => ({
  ticket: 'COD-1',
  kind: 'duplicate',
  key: 'COD-2',
  evidence: ['Same title'],
  action: 'merge',
  target: 'COD-2',
  summary: 'Merge into COD-2',
  ...over
});

const file = (proposals: unknown[] = [proposal()], reads = [read()]) => ({
  read: reads,
  proposals
});

const issuePaths = (value: unknown) => {
  const result = refineFileSchema.safeParse(value);
  return result.success ? [] : result.error.issues.map((i) => i.path);
};

describe('refineFileSchema', () => {
  it('accepts a valid file, and an empty one', () => {
    expect(refineFileSchema.safeParse(file()).success).toBe(true);
    expect(
      refineFileSchema.safeParse({ read: [], proposals: [] }).success
    ).toBe(true);
  });

  const pairs = DRIFT_KINDS.flatMap((kind) =>
    KIND_ACTIONS[kind].map((action) => [kind, action] as const)
  );

  it.each(pairs)('accepts %s with %s', (kind, action) => {
    const targeted = action === 'merge' || action === 're-parent';
    const p = proposal({
      kind,
      action,
      target: targeted ? 'COD-2' : undefined
    });
    expect(refineFileSchema.safeParse(file([p])).success).toBe(true);
  });

  it.each([
    ['duplicate', 'cancel'],
    ['too-large', 'rewrite']
  ] as [DriftKind, DriftAction][])('refuses %s with %s', (kind, action) => {
    expect(DRIFT_ACTIONS).toContain(action);
    const paths = issuePaths(
      file([proposal({ kind, action, target: undefined })])
    );
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.some((p) => p[p.length - 1] === 'action')).toBe(true);
  });

  it('needs a target for merge and re-parent', () => {
    expect(
      refineFileSchema.safeParse(file([proposal({ target: undefined })]))
        .success
    ).toBe(false);
    expect(
      refineFileSchema.safeParse(
        file([
          proposal({ kind: 'orphaned', action: 're-parent', target: undefined })
        ])
      ).success
    ).toBe(false);
  });

  it('refuses a target on cancel', () => {
    expect(
      refineFileSchema.safeParse(
        file([
          proposal({ kind: 'superseded', action: 'cancel', target: 'COD-2' })
        ])
      ).success
    ).toBe(false);
  });

  it('refuses a target equal to the ticket', () => {
    expect(
      refineFileSchema.safeParse(file([proposal({ target: 'COD-1' })])).success
    ).toBe(false);
  });

  it('refuses an unknown kind', () => {
    expect(
      refineFileSchema.safeParse(file([proposal({ kind: 'stale' })])).success
    ).toBe(false);
  });

  it('refuses empty evidence', () => {
    expect(
      refineFileSchema.safeParse(file([proposal({ evidence: [] })])).success
    ).toBe(false);
  });

  it('refuses the key -', () => {
    expect(
      refineFileSchema.safeParse(file([proposal({ key: '-' })])).success
    ).toBe(false);
  });

  it('refuses a proposal on a ticket not read', () => {
    const paths = issuePaths(file([proposal({ ticket: 'COD-9' })]));
    expect(paths).toContainEqual(['proposals', 0, 'ticket']);
  });

  it('refuses a ticket read twice', () => {
    expect(
      refineFileSchema.safeParse(file([], [read('COD-1'), read('COD-1')]))
        .success
    ).toBe(false);
  });

  it('refuses more than 50 read', () => {
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => read(`COD-${i + 1}`));
    expect(refineFileSchema.safeParse(file([], many(50))).success).toBe(true);
    expect(refineFileSchema.safeParse(file([], many(51))).success).toBe(false);
  });
});

describe('refineTicketsSchema', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    ticket: 'COD-1',
    title: 'A title',
    priority: 2,
    blocks: 1,
    project: 'started',
    ...over
  });

  it('accepts a valid row and a null project', () => {
    expect(refineTicketsSchema.safeParse([row()]).success).toBe(true);
    expect(
      refineTicketsSchema.safeParse([row({ project: null })]).success
    ).toBe(true);
  });

  it('refuses priority 5 and negative blocks', () => {
    expect(refineTicketsSchema.safeParse([row({ priority: 5 })]).success).toBe(
      false
    );
    expect(refineTicketsSchema.safeParse([row({ blocks: -1 })]).success).toBe(
      false
    );
  });

  it('refuses a ticket listed twice', () => {
    expect(
      refineTicketsSchema.safeParse([row(), row({ title: 'Again' })]).success
    ).toBe(false);
  });
});

describe('toProposals', () => {
  const parse = (proposals: unknown[]) =>
    toProposals(refineFileSchema.parse(file(proposals)));

  it('gives each proposal the id from kind, ticket and key', () => {
    const [p] = parse([proposal()]);
    expect(p?.id).toMatch(/^duplicate:COD-1:[0-9a-f]{8}$/);
    expect(p?.id).toBe(findingId('duplicate', 'COD-1', 'COD-2'));
  });

  it('drops a repeated kind, ticket and key, the first wins', () => {
    const result = parse([proposal(), proposal({ summary: 'Second' })]);
    expect(result).toHaveLength(1);
    expect(result[0]?.summary).toBe('Merge into COD-2');
  });

  it('gives the same key on two kinds two ids', () => {
    const result = parse([
      proposal(),
      proposal({ kind: 'superseded', action: 'cancel', target: undefined })
    ]);
    expect(result).toHaveLength(2);
    expect(result[0]?.id).not.toBe(result[1]?.id);
  });
});

describe('indexRowsSchema', () => {
  const [row] = toIndex({
    tickets: [
      { ticket: 'COD-1', title: 'A', priority: 2, blocks: 0, project: null }
    ],
    read: [refineFileSchema.parse(file([])).read[0] as RefineRead],
    previous: [],
    at: '2026-12-21T07:00:00.000Z'
  });
  const parse = (over: Record<string, unknown>) =>
    indexRowsSchema.safeParse([{ ...row, ...over }]).success;

  it('accepts a row toIndex gives, and an offset timestamp', () => {
    expect(parse({})).toBe(true);
    expect(parse({ refined_at: '2026-12-21T07:00:00+00:00' })).toBe(true);
  });

  it('refuses scores outside the table bounds', () => {
    expect(parse({ score: 101 })).toBe(false);
    expect(parse({ previous_score: -1 })).toBe(false);
  });

  it('refuses a refined_at that is no offset datetime', () => {
    expect(parse({ refined_at: 'last week' })).toBe(false);
    expect(parse({ refined_at: '2026-12-21T07:00:00' })).toBe(false);
  });
});
