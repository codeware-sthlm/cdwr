import { type Reel, reelSchema, shotPath } from './reel.schema';

const base = {
  lane: 'desk',
  title: 'A calmer queue header',
  why: 'The header shows what waits on Håkan first.'
};

const deskUi = {
  ...base,
  ticket: 'COD-1',
  kind: 'ui',
  before: { desk: '#/queue', query: 'empty' },
  after: 'queue.tsx'
};

const storyUi = {
  ...base,
  ticket: 'COD-2',
  kind: 'ui',
  lane: 'site',
  before: { story: 'shared-ui-button--primary' },
  after: 'button.tsx'
};

const code = { ...base, ticket: 'COD-3', kind: 'code', diff: '-a\n+b\n' };

const reel = (cards: unknown[], on = '2026-12-19') => ({ on, cards });

describe('reelSchema', () => {
  it.each([
    ['a desk before', [deskUi]],
    ['a story before', [storyUi]],
    ['a code card', [code]],
    ['all three kinds', [deskUi, storyUi, code]],
    ['no cards', []]
  ])('accepts %s', (_name, cards) => {
    expect(reelSchema.safeParse(reel(cards)).success).toBe(true);
  });

  it('fills the defaults: wild false, phone false, query empty', () => {
    const parsed = reelSchema.parse(
      reel([{ ...storyUi }, { ...deskUi, before: { desk: '#/queue' } }, code])
    ) as Reel;
    const [story, desk, diff] = parsed.cards;
    expect(story).toMatchObject({ wild: false, phone: false });
    expect(desk).toMatchObject({
      wild: false,
      phone: false,
      before: { desk: '#/queue', query: '' }
    });
    expect(diff).toMatchObject({ wild: false });
  });

  it.each([
    ['a bad ticket', [{ ...deskUi, ticket: 'cod-1' }]],
    ['a ticket without a number', [{ ...deskUi, ticket: 'COD-' }]],
    ['a bad lane', [{ ...deskUi, lane: 'web' }]],
    ['the retired area key', [{ ...deskUi, area: 'desk' }]],
    ['an after with a slash', [{ ...deskUi, after: 'dir/queue.tsx' }]],
    ['an after with ..', [{ ...deskUi, after: '../queue.tsx' }]],
    ['an after that is not .tsx', [{ ...deskUi, after: 'queue.ts' }]],
    ['a desk route without #/', [{ ...deskUi, before: { desk: '/queue' } }]],
    [
      'a story id without --',
      [{ ...storyUi, before: { story: 'shared-ui-button' } }]
    ],
    [
      'a before with both desk and story',
      [{ ...deskUi, before: { desk: '#/queue', story: 'a--b' } }]
    ],
    ['a three-line why', [{ ...deskUi, why: 'one\ntwo\nthree' }]],
    ['an empty title', [{ ...deskUi, title: '  ' }]],
    ['an empty diff', [{ ...code, diff: '' }]],
    ['an unknown kind', [{ ...code, kind: 'doc' }]],
    ['duplicate tickets', [deskUi, { ...storyUi, ticket: 'COD-1' }]],
    ['an unknown card key', [{ ...deskUi, extra: true }]],
    ['a diff on a ui card', [{ ...deskUi, diff: 'x' }]]
  ])('rejects %s', (_name, cards) => {
    expect(reelSchema.safeParse(reel(cards)).success).toBe(false);
  });

  it('accepts a two-line why', () => {
    const parsed = reelSchema.safeParse(reel([{ ...deskUi, why: 'one\ntwo' }]));
    expect(parsed.success).toBe(true);
  });

  it('rejects an unknown reel key', () => {
    expect(reelSchema.safeParse({ ...reel([deskUi]), extra: 1 }).success).toBe(
      false
    );
  });

  it.each([
    ['not a date', 'yesterday'],
    ['a month 13', '2026-13-01'],
    ['a day 32', '2026-12-32'],
    ['a date-time', '2026-12-19T10:00:00Z']
  ])('rejects %s as the day', (_name, on) => {
    expect(reelSchema.safeParse(reel([deskUi], on)).success).toBe(false);
  });
});

describe('shotPath', () => {
  it.each([
    ['2026-12-19', 'COD-1', 'before', '2026-12-19/COD-1-before.png'],
    ['2026-12-19', 'COD-1168', 'after', '2026-12-19/COD-1168-after.png']
  ] as const)('%s %s %s is %s', (on, ticket, side, expected) => {
    expect(shotPath(on, ticket, side)).toBe(expected);
  });
});
