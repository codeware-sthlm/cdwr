import type { Payload } from 'payload';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { applySiteDefinition } from './apply-site-definition';
import {
  clearDemoPassword,
  ensureDemoUser,
  rotateDemoPassword
} from './demo-user';
import {
  describeShowcaseReset,
  resetShowcase,
  resetShowcaseAlone,
  resetShowcases,
  showcasesResetSince
} from './reset-showcase';
import { withShowcaseResetLock } from './seed-lock';

vi.mock('./apply-site-definition', () => ({ applySiteDefinition: vi.fn() }));

vi.mock('./seed-lock', () => ({ withShowcaseResetLock: vi.fn() }));

vi.mock('./demo-user', () => ({
  clearDemoPassword: vi.fn(),
  ensureDemoUser: vi.fn(),
  rotateDemoPassword: vi.fn()
}));

vi.mock('./showcases', () => {
  const registry = [
    {
      slug: 'showcase-tours',
      domain: 'resor.cdwr.io',
      definition: { name: 'Resor' },
      demoUser: { email: 'demo@resor.cdwr.io', name: 'Demo' }
    },
    {
      slug: 'showcase-blog',
      domain: 'blogg.cdwr.io',
      definition: { name: 'Blogg' },
      demoUser: null
    }
  ];
  return {
    SHOWCASES: registry,
    showcaseFor: (slug: string) => registry.find((s) => s.slug === slug)
  };
});

const apply = vi.mocked(applySiteDefinition);
const lock = vi.mocked(withShowcaseResetLock);
const clear = vi.mocked(clearDemoPassword);
const ensure = vi.mocked(ensureDemoUser);
const rotate = vi.mocked(rotateDemoPassword);

type Report = Awaited<ReturnType<typeof applySiteDefinition>>;

const reportOf = (overrides: Partial<Report> = {}): Report =>
  ({
    unresolved: [],
    visitorRemoved: [],
    ...overrides
  }) as unknown as Report;

const now = new Date('2026-12-09T03:00:00.000Z');

/** A payload whose tenants are looked up by slug and whose updates are recorded */
const fakePayload = (
  provisioned: Array<string> = ['showcase-tours', 'showcase-blog'],
  showcase = true,
  managedPages = 1
) => {
  const find = vi.fn(
    async ({ where }: { where: { slug: { equals: string } } }) => ({
      docs: provisioned.includes(where.slug.equals)
        ? [{ id: provisioned.indexOf(where.slug.equals) + 1, showcase }]
        : []
    })
  );
  const count = vi.fn(async (_args: Record<string, unknown>) => ({
    totalDocs: managedPages
  }));
  const update = vi.fn(async (_args: Record<string, unknown>) => ({}));
  const error = vi.fn();
  return {
    payload: { find, count, update, logger: { error } } as unknown as Payload,
    find,
    count,
    update,
    error
  };
};

beforeEach(() => {
  vi.resetAllMocks();
  apply.mockResolvedValue(reportOf());
  ensure.mockResolvedValue(7);
  lock.mockImplementation((async (_payload: Payload, fn: () => unknown) => ({
    busy: false,
    value: await fn()
  })) as unknown as typeof withShowcaseResetLock);
});

describe('resetShowcase', () => {
  it('throws for a slug outside the registry', async () => {
    const { payload } = fakePayload();

    await expect(resetShowcase(payload, 'nope')).rejects.toThrow(
      "'nope' is not in the showcase registry"
    );
  });

  it('skips a showcase with no tenant', async () => {
    const { payload, update } = fakePayload([]);

    await expect(
      resetShowcase(payload, 'showcase-tours', { now })
    ).resolves.toEqual({
      slug: 'showcase-tours',
      status: 'not-provisioned'
    });

    expect(apply).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('leaves a tenant that is not flagged as a showcase alone', async () => {
    const { payload, update } = fakePayload(['showcase-tours'], false);

    await expect(
      resetShowcase(payload, 'showcase-tours', { dryRun: false, now })
    ).resolves.toEqual({ slug: 'showcase-tours', status: 'not-a-showcase' });

    expect(apply).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('leaves a flagged tenant with no page of the definition alone', async () => {
    const { payload, update, count } = fakePayload(['showcase-tours'], true, 0);

    await expect(
      resetShowcase(payload, 'showcase-tours', { dryRun: false, now })
    ).resolves.toEqual({ slug: 'showcase-tours', status: 'not-a-showcase' });

    expect(count).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'pages',
        overrideAccess: true,
        where: {
          and: [{ tenant: { equals: 1 } }, { managedBy: { equals: 'Resor' } }]
        }
      })
    );
    expect(apply).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('logs a failed record and keeps the result, marked unrecorded', async () => {
    const { payload, update, error } = fakePayload();
    update.mockRejectedValue(new Error('db gone'));

    const result = await resetShowcase(payload, 'showcase-tours', {
      dryRun: false,
      now
    });

    expect(result).toMatchObject({ status: 'reset', recorded: false });
    expect(update).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledOnce();
    expect(String(error.mock.calls[0][0])).toContain('db gone');
  });

  it('keeps a failed result when recording it fails too', async () => {
    apply.mockRejectedValue(new Error('boom'));
    const { payload, update, error } = fakePayload();
    update.mockRejectedValue(new Error('db gone'));

    await expect(
      resetShowcase(payload, 'showcase-tours', { dryRun: false, now })
    ).resolves.toEqual({
      slug: 'showcase-tours',
      status: 'failed',
      error: 'boom',
      recorded: false
    });

    expect(error).toHaveBeenCalledOnce();
  });

  it('is a dry run by default and writes no outcome', async () => {
    const { payload, update } = fakePayload();

    const result = await resetShowcase(payload, 'showcase-tours', { now });

    expect(result).toMatchObject({ status: 'reset', recorded: true });
    expect(apply).toHaveBeenCalledWith(
      payload,
      { name: 'Resor' },
      expect.objectContaining({
        tenantSlug: 'showcase-tours',
        reset: true,
        dryRun: true
      })
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('records ok after a real run', async () => {
    const { payload, update } = fakePayload();

    const result = await resetShowcase(payload, 'showcase-tours', {
      dryRun: false,
      now
    });

    expect(result.status).toBe('reset');
    expect(apply).toHaveBeenCalledWith(
      payload,
      { name: 'Resor' },
      expect.objectContaining({ dryRun: false, reset: true })
    );
    expect(update).toHaveBeenCalledOnce();
    const args = update.mock.calls[0][0];
    expect(args).toMatchObject({
      collection: 'tenants',
      data: {
        showcaseResetAt: now.toISOString(),
        showcaseResetOutcome: 'ok'
      },
      overrideAccess: true
    });
    expect(args).not.toHaveProperty('req');
    expect(args).not.toHaveProperty('transactionID');
  });

  it('records the message when the apply throws', async () => {
    apply.mockRejectedValue(new Error('boom'));
    const { payload, update } = fakePayload();

    await expect(
      resetShowcase(payload, 'showcase-tours', { dryRun: false, now })
    ).resolves.toEqual({
      slug: 'showcase-tours',
      status: 'failed',
      error: 'boom',
      recorded: true
    });

    expect(update.mock.calls[0][0]).toMatchObject({
      data: { showcaseResetOutcome: 'failed: boom' }
    });
  });

  it('cuts a long outcome to 500 characters', async () => {
    apply.mockRejectedValue(new Error('x'.repeat(800)));
    const { payload, update } = fakePayload();

    await resetShowcase(payload, 'showcase-tours', { dryRun: false, now });

    const { data } = update.mock.calls[0][0] as {
      data: { showcaseResetOutcome: string };
    };
    expect(data.showcaseResetOutcome).toHaveLength(500);
    expect(data.showcaseResetOutcome.startsWith('failed: ')).toBe(true);
  });

  it('fails a real run that left references unresolved', async () => {
    apply.mockResolvedValue(
      reportOf({ unresolved: [{}] as unknown as Report['unresolved'] })
    );
    const { payload, update } = fakePayload();

    const result = await resetShowcase(payload, 'showcase-tours', {
      dryRun: false,
      now
    });

    expect(result.status).toBe('failed');
    const { data } = update.mock.calls[0][0] as {
      data: { showcaseResetOutcome: string };
    };
    expect(data.showcaseResetOutcome.startsWith('failed: ')).toBe(true);
  });

  it('fails a dry run that throws, writing nothing', async () => {
    apply.mockRejectedValue(new Error('boom'));
    const { payload, update } = fakePayload();

    await expect(
      resetShowcase(payload, 'showcase-tours', { now })
    ).resolves.toEqual({
      slug: 'showcase-tours',
      status: 'failed',
      error: 'boom',
      recorded: true
    });

    expect(update).not.toHaveBeenCalled();
  });

  it('renews the demo login after a real reset', async () => {
    const { payload } = fakePayload();

    const result = await resetShowcase(payload, 'showcase-tours', {
      dryRun: false,
      now
    });

    expect(result.status).toBe('reset');
    expect(ensure).toHaveBeenCalledWith(payload, {
      tenantId: 1,
      email: 'demo@resor.cdwr.io',
      name: 'Demo'
    });
    expect(rotate).toHaveBeenCalledWith(payload, {
      tenantId: 1,
      userId: 7,
      email: 'demo@resor.cdwr.io'
    });
    expect(clear).not.toHaveBeenCalled();
  });

  it('clears the shown password of a showcase without a demo login', async () => {
    const { payload } = fakePayload();

    await resetShowcase(payload, 'showcase-blog', { dryRun: false, now });

    expect(clear).toHaveBeenCalledWith(payload, 2);
    expect(ensure).not.toHaveBeenCalled();
    expect(rotate).not.toHaveBeenCalled();
  });

  it('leaves the demo login alone on a dry run', async () => {
    const { payload } = fakePayload();

    await resetShowcase(payload, 'showcase-tours', { now });

    expect(ensure).not.toHaveBeenCalled();
    expect(rotate).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
  });

  it('leaves the demo login alone when the reset fails', async () => {
    apply.mockRejectedValue(new Error('boom'));
    const { payload } = fakePayload();

    await resetShowcase(payload, 'showcase-tours', { dryRun: false, now });

    expect(ensure).not.toHaveBeenCalled();
    expect(rotate).not.toHaveBeenCalled();
  });

  it('fails the reset when the rotation fails', async () => {
    rotate.mockRejectedValue(new Error('db gone'));
    const { payload, update } = fakePayload();

    await expect(
      resetShowcase(payload, 'showcase-tours', { dryRun: false, now })
    ).resolves.toEqual({
      slug: 'showcase-tours',
      status: 'failed',
      error: 'demo login: db gone',
      recorded: true
    });
    expect(update.mock.calls[0][0]).toMatchObject({
      data: { showcaseResetOutcome: 'failed: demo login: db gone' }
    });
  });
});

describe('resetShowcases', () => {
  it('resets every showcase for real, in registry order, past a failure', async () => {
    apply.mockRejectedValueOnce(new Error('boom'));
    const { payload } = fakePayload();

    const run = await resetShowcases(payload, { now });

    expect(run).toMatchObject({
      busy: false,
      results: [
        { slug: 'showcase-tours', status: 'failed', error: 'boom' },
        { slug: 'showcase-blog', status: 'reset' }
      ]
    });
    expect(apply).toHaveBeenCalledTimes(2);
    for (const call of apply.mock.calls) {
      expect(call[2]).toMatchObject({ dryRun: false });
    }
  });

  it('goes on to the next showcase when recording one fails', async () => {
    const { payload, update, error } = fakePayload();
    update.mockRejectedValueOnce(new Error('db gone'));

    const run = await resetShowcases(payload, { now });

    expect(run).toMatchObject({
      busy: false,
      results: [
        { slug: 'showcase-tours', status: 'reset' },
        { slug: 'showcase-blog', status: 'reset' }
      ]
    });
    expect(apply).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledOnce();
  });

  it('applies nothing when another machine holds the lock', async () => {
    lock.mockResolvedValue({ busy: true });
    const { payload } = fakePayload();

    await expect(resetShowcases(payload)).resolves.toEqual({ busy: true });

    expect(apply).not.toHaveBeenCalled();
  });
});

describe('resetShowcaseAlone', () => {
  it('resets the showcase when the lock is free', async () => {
    const { payload } = fakePayload();

    const result = await resetShowcaseAlone(payload, 'showcase-tours', {
      dryRun: false,
      now
    });

    expect(result.status).toBe('reset');
    expect(lock).toHaveBeenCalledOnce();
    expect(apply).toHaveBeenCalledOnce();
  });

  it('says busy and applies nothing when another reset holds the lock', async () => {
    lock.mockResolvedValue({ busy: true });
    const { payload, update } = fakePayload();

    await expect(
      resetShowcaseAlone(payload, 'showcase-tours', { dryRun: false, now })
    ).resolves.toEqual({ slug: 'showcase-tours', status: 'busy' });

    expect(apply).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});

describe('showcasesResetSince', () => {
  const since = new Date('2026-12-15T02:00:00.000Z');
  const tonight = '2026-12-15T02:31:00.000Z';
  const lastNight = '2026-12-14T02:31:00.000Z';

  const tenants = (
    docs: Array<{
      showcaseResetAt?: string | null;
      showcaseResetOutcome?: string | null;
    }>
  ) => {
    const find = vi.fn(async (_args: Record<string, unknown>) => ({ docs }));
    return { payload: { find } as unknown as Payload, find };
  };

  it('asks for the registry slugs flagged as showcases only', async () => {
    const { payload, find } = tenants([]);

    await showcasesResetSince(payload, since);

    expect(find).toHaveBeenCalledWith({
      collection: 'tenants',
      where: {
        and: [
          { slug: { in: ['showcase-tours', 'showcase-blog'] } },
          { showcase: { equals: true } }
        ]
      },
      depth: 0,
      pagination: false,
      overrideAccess: true
    });
  });

  it.each([
    [
      'every showcase reset well tonight',
      [
        { showcaseResetAt: tonight, showcaseResetOutcome: 'ok' },
        { showcaseResetAt: tonight, showcaseResetOutcome: 'ok' }
      ],
      true
    ],
    [
      'one was last reset before tonight',
      [
        { showcaseResetAt: tonight, showcaseResetOutcome: 'ok' },
        { showcaseResetAt: lastNight, showcaseResetOutcome: 'ok' }
      ],
      false
    ],
    [
      'one failed tonight',
      [
        { showcaseResetAt: tonight, showcaseResetOutcome: 'ok' },
        { showcaseResetAt: tonight, showcaseResetOutcome: 'failed: boom' }
      ],
      false
    ],
    [
      'reset exactly at the start',
      [{ showcaseResetAt: since.toISOString(), showcaseResetOutcome: 'ok' }],
      true
    ],
    ['no showcase tenant', [], false],
    [
      'none has a record',
      [{ showcaseResetAt: null, showcaseResetOutcome: null }, {}],
      false
    ],
    [
      'one never reset beside one reset tonight',
      [
        { showcaseResetAt: tonight, showcaseResetOutcome: 'ok' },
        { showcaseResetAt: null, showcaseResetOutcome: null }
      ],
      true
    ]
  ])('%s: %s', async (_label, docs, expected) => {
    const { payload } = tenants(docs);

    await expect(showcasesResetSince(payload, since)).resolves.toBe(expected);
  });
});

describe('describeShowcaseReset', () => {
  it('says a tenant that is not a showcase was skipped', () => {
    expect(
      describeShowcaseReset({
        slug: 'showcase-tours',
        status: 'not-a-showcase'
      })
    ).toBe('showcase-tours: not flagged as a showcase, skipped');
  });

  it('says a busy lock skipped the reset', () => {
    expect(
      describeShowcaseReset({ slug: 'showcase-tours', status: 'busy' })
    ).toBe('showcase-tours: another reset is running, skipped');
  });

  it('says a missing tenant was skipped', () => {
    expect(
      describeShowcaseReset({
        slug: 'showcase-tours',
        status: 'not-provisioned'
      })
    ).toBe('showcase-tours: not provisioned, skipped');
  });

  it('carries the failure', () => {
    expect(
      describeShowcaseReset({
        slug: 'showcase-tours',
        status: 'failed',
        error: 'boom',
        recorded: true
      })
    ).toBe('showcase-tours: failed: boom');
  });

  it('says so when the outcome was not recorded', () => {
    expect(
      describeShowcaseReset({
        slug: 'showcase-tours',
        status: 'failed',
        error: 'boom',
        recorded: false
      })
    ).toBe('showcase-tours: failed: boom (outcome not recorded)');
    expect(
      describeShowcaseReset({
        slug: 'showcase-tours',
        status: 'reset',
        report: reportOf(),
        recorded: false
      })
    ).toBe(
      'showcase-tours: reset, nothing a visitor left (outcome not recorded)'
    );
  });

  it('counts what a visitor left by collection', () => {
    const report = reportOf({
      visitorRemoved: [
        { collection: 'pages', identifier: 'a', id: 1 },
        { collection: 'pages', identifier: 'b', id: 2 },
        { collection: 'tour-signups', identifier: '#3', id: 3 }
      ] as unknown as Report['visitorRemoved']
    });

    expect(
      describeShowcaseReset({
        slug: 'showcase-tours',
        status: 'reset',
        report,
        recorded: true
      })
    ).toBe(
      'showcase-tours: reset, removed 2 pages, 1 tour-signups a visitor left'
    );
  });

  it('says so when a visitor left nothing', () => {
    expect(
      describeShowcaseReset({
        slug: 'showcase-tours',
        status: 'reset',
        report: reportOf(),
        recorded: true
      })
    ).toBe('showcase-tours: reset, nothing a visitor left');
  });
});
