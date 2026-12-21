import type {
  IndexRow,
  RefineRead,
  RefineTicket,
  Size,
  Validity
} from './refine.schema';
import { scoreOf, toIndex } from './refine.score';

const AT = '2026-12-21T07:00:00Z';

const ticket = (over: Partial<RefineTicket> = {}): RefineTicket => ({
  ticket: 'COD-1',
  title: 'A title',
  priority: 0,
  blocks: 0,
  project: null,
  ...over
});

const read = (
  over: {
    sentry?: boolean;
    tenantFacing?: boolean;
    size?: Size;
    validity?: Validity;
    ticket?: string;
  } = {}
): RefineRead => ({
  ticket: over.ticket ?? 'COD-1',
  impact: {
    sentry: over.sentry ?? false,
    tenantFacing: over.tenantFacing ?? false,
    evidence: ['impact evidence']
  },
  size: { value: over.size ?? 'large', evidence: ['size evidence'] },
  validity: { value: over.validity ?? 'valid', evidence: ['valid evidence'] }
});

/** The row of one ticket read this run */
const rowOf = (t: Partial<RefineTicket>, r: Parameters<typeof read>[0] = {}) =>
  toIndex({
    tickets: [ticket(t)],
    read: [read(r)],
    previous: [],
    at: AT
  })[0]!;

describe('toIndex points', () => {
  it.each([
    [0, 0],
    [1, 30],
    [2, 22],
    [3, 14],
    [4, 6]
  ])('priority %i gives %i points', (priority, points) => {
    const row = rowOf({ priority });
    expect(row.parts.priority.points).toBe(points);
    expect(row.score).toBe(points);
  });

  it.each([
    [0, 0],
    [1, 7],
    [2, 14],
    [3, 20],
    [4, 20]
  ])('blocking %i gives %i points', (blocks, points) => {
    expect(rowOf({ blocks }).parts.blocks.points).toBe(points);
  });

  it.each([
    ['sentry', { sentry: true }, 10],
    ['tenant facing', { tenantFacing: true }, 10],
    ['both', { sentry: true, tenantFacing: true }, 20]
  ])('impact %s gives %i points', (_name, flags, points) => {
    expect(rowOf({}, flags).parts.impact.points).toBe(points);
  });

  it.each([
    ['started', 15],
    ['other', 5],
    [null, 0]
  ] as const)('project %s gives %i points', (project, points) => {
    expect(rowOf({ project }).parts.project.points).toBe(points);
  });

  it.each([
    ['small', 15],
    ['medium', 8],
    ['large', 0]
  ] as const)('size %s gives %i points', (size, points) => {
    expect(rowOf({}, { size }).parts.size.points).toBe(points);
  });
});

describe('validity multiplier', () => {
  it.each([
    ['valid', 50],
    ['unsure', 35],
    ['obsolete', 20]
  ] as const)('a sum of 50 scores %s as %i', (validity, score) => {
    const row = rowOf({ priority: 1, blocks: 3 }, { validity });
    expect(row.score).toBe(score);
    expect(scoreOf(row.parts)).toBe(score);
  });

  it('rounds 10.5 up to 11', () => {
    expect(rowOf({}, { size: 'small', validity: 'unsure' }).score).toBe(11);
  });
});

describe('toIndex rows', () => {
  it('marks a read ticket judged, with refined_at and the previous score', () => {
    const previous = rowOf({ priority: 4 });
    const [row] = toIndex({
      tickets: [ticket({ priority: 1 })],
      read: [read()],
      previous: [{ ...previous, score: 6 }],
      at: AT
    });
    expect(row?.judged).toBe(true);
    expect(row?.refined_at).toBe(AT);
    expect(row?.previous_score).toBe(6);
    expect(row?.score).toBe(30);
  });

  it('carries the judged parts of a ticket not read, scoring from current facts', () => {
    const first = toIndex({
      tickets: [ticket({ priority: 4 })],
      read: [read({ sentry: true, size: 'small', validity: 'unsure' })],
      previous: [],
      at: '2026-12-14T07:00:00Z'
    });
    const second = toIndex({
      tickets: [ticket({ priority: 1 })],
      read: [],
      previous: first,
      at: AT
    })[0]!;
    expect(second.parts.impact).toEqual(first[0]?.parts.impact);
    expect(second.parts.size).toEqual(first[0]?.parts.size);
    expect(second.parts.validity).toEqual(first[0]?.parts.validity);
    expect(second.refined_at).toBe('2026-12-14T07:00:00Z');
    expect(second.judged).toBe(true);
    expect(second.previous_score).toBe(first[0]?.score);
    // (6 + 10 + 15) * 0.7 = 21.7 -> 22, then (30 + 10 + 15) * 0.7 = 38.5 -> 39
    expect(first[0]?.score).toBe(22);
    expect(second.score).toBe(39);
  });

  it('gives the same rows for the same inputs', () => {
    const first = toIndex({
      tickets: [ticket()],
      read: [read({ tenantFacing: true })],
      previous: [],
      at: AT
    });
    const input = {
      tickets: [ticket({ priority: 2 })],
      read: [],
      previous: first,
      at: AT
    };
    expect(toIndex(input)).toEqual(toIndex(input));
  });

  it('gives an unread ticket with no previous row the defaults', () => {
    const [row] = toIndex({
      tickets: [ticket()],
      read: [],
      previous: [],
      at: AT
    });
    expect(row?.judged).toBe(false);
    expect(row?.refined_at).toBeNull();
    expect(row?.previous_score).toBeNull();
    expect(row?.parts.impact.points).toBe(0);
    expect(row?.parts.size.value).toBe('medium');
    expect(row?.parts.size.points).toBe(8);
    expect(row?.parts.validity.multiplier).toBe(1);
  });

  it('gives no row for a previous row whose ticket is gone', () => {
    const gone: IndexRow = { ...rowOf({ ticket: 'COD-9' }), ticket: 'COD-9' };
    const rows = toIndex({
      tickets: [ticket()],
      read: [],
      previous: [gone],
      at: AT
    });
    expect(rows.map((r) => r.ticket)).toEqual(['COD-1']);
  });

  it('gives no row for a read ticket missing from the tickets', () => {
    const rows = toIndex({
      tickets: [ticket()],
      read: [read({ ticket: 'COD-9' })],
      previous: [],
      at: AT
    });
    expect(rows.map((r) => r.ticket)).toEqual(['COD-1']);
  });

  it('carries evidence on each part', () => {
    const { parts } = rowOf(
      { priority: 2, blocks: 1, project: 'started' },
      { sentry: true }
    );
    expect(parts.priority.evidence.join(' ')).toContain('High');
    expect(parts.blocks.evidence.join(' ')).toContain('blocks 1 open ticket');
    expect(parts.project.evidence.join(' ')).toContain('started');
    expect(parts.impact.evidence).toEqual(['impact evidence']);
    expect(parts.size.evidence).toEqual(['size evidence']);
    expect(parts.validity.evidence).toEqual(['valid evidence']);
  });
});
