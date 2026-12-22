import {
  findingId,
  reviewFileSchema,
  reviewFindingSchema,
  reviewIndexSchema,
  reviewOwnSchema,
  reviewSchema,
  toReview
} from './review.schema';

const ownItem = () => ({
  at: '2026-11-20T07:12:00Z',
  kind: 'merge' as string,
  ticket: 'COD-1' as string | null,
  pr: 5 as number | null,
  title: 'A title' as string | null,
  target: null as string | null,
  result: 'merged',
  reason: null as string | null
});

describe('reviewOwnSchema', () => {
  const own = (item = ownItem()) => ({
    since: '2026-11-19T07:00:00Z',
    until: '2026-11-20T07:00:00Z',
    items: [item]
  });

  it('accepts a valid list, and an empty one', () => {
    expect(reviewOwnSchema.safeParse(own()).success).toBe(true);
    expect(reviewOwnSchema.safeParse({ ...own(), items: [] }).success).toBe(
      true
    );
  });

  it.each(['merge', 'deploy', 'apply', 'self-deploy'])(
    'accepts kind %s',
    (kind) => {
      expect(
        reviewOwnSchema.safeParse(own({ ...ownItem(), kind })).success
      ).toBe(true);
    }
  );

  it('accepts nulls for the optional fields', () => {
    expect(
      reviewOwnSchema.safeParse(
        own({ ...ownItem(), ticket: null, pr: null, title: null })
      ).success
    ).toBe(true);
  });

  it('rejects an unknown kind', () => {
    expect(
      reviewOwnSchema.safeParse(own({ ...ownItem(), kind: 'rollback' })).success
    ).toBe(false);
  });

  it('rejects an empty result', () => {
    expect(
      reviewOwnSchema.safeParse(own({ ...ownItem(), result: '' })).success
    ).toBe(false);
  });

  it('rejects a non-integer pr', () => {
    expect(
      reviewOwnSchema.safeParse(own({ ...ownItem(), pr: 1.5 })).success
    ).toBe(false);
  });

  it('rejects a missing since or until', () => {
    const { since: _since, ...rest } = own();
    expect(reviewOwnSchema.safeParse(rest).success).toBe(false);
  });
});

describe('reviewIndexSchema', () => {
  const index = () => ({
    at: '2026-12-20T05:00:00Z',
    tickets: [{ ticket: 'COD-1', title: 'A title', score: 80 }]
  });

  it('accepts an index, and an empty one', () => {
    expect(reviewIndexSchema.safeParse(index()).success).toBe(true);
    expect(
      reviewIndexSchema.safeParse({ ...index(), tickets: [] }).success
    ).toBe(true);
  });

  it('rejects a missing at, a bad ticket and a non-number score', () => {
    const { at: _at, ...rest } = index();
    expect(reviewIndexSchema.safeParse(rest).success).toBe(false);
    expect(
      reviewIndexSchema.safeParse({
        ...index(),
        tickets: [{ ticket: 'x', title: 't', score: 1 }]
      }).success
    ).toBe(false);
    expect(
      reviewIndexSchema.safeParse({
        ...index(),
        tickets: [{ ticket: 'COD-1', title: 't', score: '1' }]
      }).success
    ).toBe(false);
  });
});

const valid = () => ({
  brief: 'Two tickets wait on you.',
  actions: [
    {
      ticket: 'COD-1',
      action: 'Merge the pull request',
      why: 'Checks are green',
      evidence: ['PR #1']
    }
  ],
  findings: [
    {
      id: 'missing-plan:COD-2:0123abcd',
      ticket: 'COD-2',
      kind: 'Missing plan',
      severity: 'blocks' as const,
      evidence: ['No plan comment'],
      fix: 'Write the plan'
    }
  ],
  stale: [{ ticket: 'COD-3', why: 'Idle for a month', evidence: [] }],
  suggestions: [{ ticket: 'COD-4', why: 'Small and ready' }]
});

describe('reviewSchema', () => {
  it('parses a valid review', () => {
    expect(reviewSchema.safeParse(valid()).success).toBe(true);
  });

  it('fails when a field is missing', () => {
    const { brief: _brief, ...rest } = valid();
    expect(reviewSchema.safeParse(rest).success).toBe(false);
  });

  it('fails with more than three suggestions', () => {
    const review = valid();
    review.suggestions = Array.from({ length: 4 }, () => ({
      ticket: 'COD-4',
      why: 'Why'
    }));
    expect(reviewSchema.safeParse(review).success).toBe(false);
  });

  it('fails with more than seven actions', () => {
    const review = valid();
    review.actions = Array.from({ length: 8 }, () => review.actions[0]!);
    expect(reviewSchema.safeParse(review).success).toBe(false);
  });

  it('fails an id of the wrong format', () => {
    const review = valid();
    review.findings[0]!.id = 'missing-plan:COD-2:xyz';
    expect(reviewSchema.safeParse(review).success).toBe(false);
  });

  it('fails an id whose ticket differs from the finding', () => {
    const review = valid();
    review.findings[0]!.id = 'missing-plan:COD-9:0123abcd';
    expect(reviewSchema.safeParse(review).success).toBe(false);
  });
});

describe('findingId', () => {
  it('is stable and matches the id format', () => {
    const id = findingId('Missing plan!', 'COD-2', 'No plan comment');
    expect(id).toBe(findingId('Missing plan!', 'COD-2', 'No plan comment'));
    expect(id).toMatch(/^[a-z0-9-]+:COD-\d+:[0-9a-f]{8}$/);
    expect(id.startsWith('missing-plan:COD-2:')).toBe(true);
  });

  it('differs with the text', () => {
    expect(findingId('a', 'COD-1', 'x')).not.toBe(findingId('a', 'COD-1', 'y'));
  });
});

const file = () => {
  const { findings: _findings, ...rest } = valid();
  return {
    ...rest,
    findings: [
      {
        ticket: 'COD-2',
        kind: 'Missing plan',
        key: 'COD-621',
        severity: 'blocks' as const,
        evidence: ['No plan comment'],
        fix: 'Write the plan'
      }
    ]
  };
};

describe('toReview', () => {
  it('turns a valid file into a valid review', () => {
    const parsed = reviewFileSchema.parse(file());
    const review = toReview(parsed);
    expect(review.findings[0]?.id).toBe(
      findingId('missing-plan', 'COD-2', 'COD-621')
    );
    expect(review.findings[0]?.kind).toBe('missing-plan');
    expect(reviewSchema.safeParse(review).success).toBe(true);
  });

  it('keeps ids stable whatever the evidence and fix wording', () => {
    const a = file();
    const b = file();
    b.findings[0]!.kind = 'missing_plan';
    b.findings[0]!.evidence = ['Reworded'];
    b.findings[0]!.fix = 'Another fix';
    const idA = toReview(reviewFileSchema.parse(a)).findings[0]?.id;
    const idB = toReview(reviewFileSchema.parse(b)).findings[0]?.id;
    expect(idA).toBe(idB);
  });

  it('gives another key another id', () => {
    const b = file();
    b.findings[0]!.key = 'COD-622';
    expect(toReview(reviewFileSchema.parse(b)).findings[0]?.id).not.toBe(
      toReview(reviewFileSchema.parse(file())).findings[0]?.id
    );
  });

  it('drops a duplicate id, the first wins', () => {
    const f = file();
    f.findings.push({ ...f.findings[0]!, fix: 'Second' });
    const review = toReview(reviewFileSchema.parse(f));
    expect(review.findings).toHaveLength(1);
    expect(review.findings[0]?.fix).toBe('Write the plan');
  });

  it('requires a key', () => {
    const f = file();
    const { key: _key, ...noKey } = f.findings[0]!;
    expect(
      reviewFileSchema.safeParse({ ...f, findings: [noKey] }).success
    ).toBe(false);
  });

  it.each(['', '   ', '-', ' - '])('refuses the key %j', (key) => {
    const f = file();
    expect(
      reviewFileSchema.safeParse({
        ...f,
        findings: [{ ...f.findings[0]!, key }]
      }).success
    ).toBe(false);
  });
});

describe('flow findings', () => {
  const flow = () => ({
    ticket: 'flow',
    kind: 'Flow',
    key: 'stuck-merge',
    severity: 'note' as const,
    evidence: ['Two PRs idle'],
    fix: 'Look at the queue'
  });

  it('passes the file schema and gets a flow id', () => {
    const f = { ...file(), findings: [flow()] };
    const review = toReview(reviewFileSchema.parse(f));
    expect(review.findings[0]?.id).toBe(
      findingId('flow', 'flow', 'stuck-merge')
    );
    expect(review.findings[0]?.id).toMatch(/^flow:flow:[0-9a-f]{8}$/);
    expect(reviewSchema.safeParse(review).success).toBe(true);
  });

  it('gives a flow ticket the flow kind whatever kind it was written with', () => {
    const f = { ...file(), findings: [{ ...flow(), kind: 'Missing plan' }] };
    const parsed = reviewFileSchema.parse(f);
    expect(parsed.findings[0]?.kind).toBe('flow');
    expect(toReview(parsed).findings[0]?.id).toBe(
      findingId('flow', 'flow', 'stuck-merge')
    );
  });

  it('keeps the kind of a COD ticket, even flow', () => {
    const f = { ...file(), findings: [{ ...flow(), ticket: 'COD-2' }] };
    const parsed = reviewFileSchema.parse(f);
    expect(parsed.findings[0]?.ticket).toBe('COD-2');
    expect(parsed.findings[0]?.kind).toBe('flow');
  });

  it('refuses a third flow finding but not a third COD finding', () => {
    const three = (ticket: string) => ({
      ...file(),
      findings: ['a', 'b', 'c'].map((key) => ({ ...flow(), ticket, key }))
    });
    expect(reviewFileSchema.safeParse(three('flow')).success).toBe(false);
    expect(reviewFileSchema.safeParse(three('COD-2')).success).toBe(true);
  });

  it('parses a stored flow finding', () => {
    const stored = {
      id: 'flow:flow:0123abcd',
      ticket: 'flow',
      kind: 'flow',
      severity: 'note',
      evidence: [],
      fix: 'Look'
    };
    expect(reviewFindingSchema.safeParse(stored).success).toBe(true);
    expect(
      reviewFindingSchema.safeParse({ ...stored, id: 'flow:COD-1:0123abcd' })
        .success
    ).toBe(false);
  });

  it('keeps COD-only tickets for actions', () => {
    const r = valid();
    r.actions[0]!.ticket = 'flow';
    expect(reviewSchema.safeParse(r).success).toBe(false);
  });
});
