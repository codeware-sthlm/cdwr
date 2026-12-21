import { checkRefine } from './refine-check.logic';

const AT = '2026-12-21T07:00:00.000Z';

const read = (ticket: string) => ({
  ticket,
  impact: { sentry: false, tenantFacing: true, evidence: ['Tenant page'] },
  size: { value: 'small', evidence: ['One file'] },
  validity: { value: 'valid', evidence: ['Still true'] }
});

const proposal = {
  ticket: 'COD-1',
  kind: 'superseded',
  key: 'COD-2',
  evidence: ['COD-2 did it'],
  action: 'cancel',
  summary: 'Cancel it'
};

const file = { read: [read('COD-1')], proposals: [proposal] };

const tickets = [
  { ticket: 'COD-1', title: 'One', priority: 2, blocks: 1, project: 'started' },
  { ticket: 'COD-2', title: 'Two', priority: 0, blocks: 0, project: null }
];

const run = (
  over: {
    file?: unknown;
    tickets?: unknown;
    previous?: string;
    cost?: number;
    model?: string;
  } = {}
) =>
  checkRefine(JSON.stringify(over.file ?? file), {
    tickets: JSON.stringify(over.tickets ?? tickets),
    previous: over.previous,
    host: 'mac',
    at: AT,
    cost: over.cost,
    model: over.model
  });

describe('checkRefine', () => {
  it('accepts a valid file and gives one index row per ticket', () => {
    const result = run();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.index.map((row) => row.ticket)).toEqual(['COD-1', 'COD-2']);
      expect(result.index[0]).toMatchObject({
        judged: true,
        refined_at: AT,
        previous_score: null
      });
      expect(result.index[1]).toMatchObject({
        judged: false,
        refined_at: null
      });
    }
  });

  it('fails on text that is not JSON, in one line', () => {
    const result = checkRefine('{nope', {
      tickets: '[]',
      host: 'mac',
      at: AT
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toMatch(/^failed: not JSON: /);
      expect(result.message).not.toContain('\n');
    }
  });

  it('names the first schema issue', () => {
    expect(run({ file: { read: [] } })).toEqual({
      ok: false,
      message: 'failed: proposals: Required'
    });
  });

  it('refuses a secret in a proposal summary, naming its path', () => {
    expect(
      run({
        file: {
          ...file,
          proposals: [{ ...proposal, summary: `token ghp_${'aB3d'.repeat(9)}` }]
        }
      })
    ).toEqual({
      ok: false,
      message: 'failed: secret-like text in proposals.0.summary'
    });
  });

  it('refuses a secret in a ticket title, naming its path', () => {
    expect(
      run({
        tickets: [{ ...tickets[0], title: `token ghp_${'aB3d'.repeat(9)}` }]
      })
    ).toEqual({
      ok: false,
      message: 'failed: secret-like text in index.0.title'
    });
  });

  it('refuses a secret in the host flag', () => {
    const result = checkRefine(JSON.stringify(file), {
      tickets: JSON.stringify(tickets),
      host: `ghp_${'aB3d'.repeat(9)}`,
      at: AT
    });
    expect(result).toEqual({
      ok: false,
      message: 'failed: secret-like text in refinement.host'
    });
  });

  it('names a bad tickets file', () => {
    const notJson = checkRefine(JSON.stringify(file), {
      tickets: '{nope',
      host: 'mac',
      at: AT
    });
    expect(!notJson.ok && notJson.message).toMatch(
      /^failed: tickets: not JSON: /
    );
    expect(run({ tickets: [{ ticket: 'COD-1' }] })).toEqual({
      ok: false,
      message: 'failed: tickets: 0.title: Required'
    });
  });

  it('names a bad previous file', () => {
    const notJson = run({ previous: '{nope' });
    expect(!notJson.ok && notJson.message).toMatch(
      /^failed: previous: not JSON: /
    );
    const bad = run({ previous: JSON.stringify([{ ticket: 'COD-1' }]) });
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.message).toMatch(/^failed: previous: 0\./);
  });

  it('carries the previous score into previous_score', () => {
    const first = run();
    if (!first.ok) throw new Error(first.message);
    const second = run({ previous: JSON.stringify(first.index) });
    expect(second.ok && second.index.map((row) => row.previous_score)).toEqual(
      first.index.map((row) => row.score)
    );
  });

  it('builds the refinement row', () => {
    const result = run();
    expect(result.ok && result.refinement).toMatchObject({
      host: 'mac',
      read: ['COD-1'],
      tickets: 2,
      cost: null,
      model: null
    });
    expect(result.ok && result.refinement.proposals.map((p) => p.id)).toEqual([
      expect.stringMatching(/^superseded:COD-1:[0-9a-f]{8}$/)
    ]);
  });

  it('keeps the cost and model it is given', () => {
    const result = run({ cost: 0.5, model: 'sonnet' });
    expect(result.ok && result.refinement).toMatchObject({
      cost: 0.5,
      model: 'sonnet'
    });
  });
});
