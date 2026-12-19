import { type Card, type UiCard, cardSchema } from './reel.schema';
import {
  afterUrl,
  beforeTarget,
  beforeUrl,
  cardRow,
  cardTableRow,
  imageCount,
  serversNeeded,
  viewportOf
} from './shots.logic';

const common = {
  area: 'desk',
  title: 'A calmer queue header',
  why: 'It shows what waits first.'
};

const ui = (extra: Record<string, unknown>): UiCard =>
  cardSchema.parse({
    ...common,
    ticket: 'COD-1',
    kind: 'ui',
    before: { desk: '#/queue' },
    after: 'queue.tsx',
    ...extra
  }) as UiCard;

const code: Card = cardSchema.parse({
  ...common,
  ticket: 'COD-3',
  kind: 'code',
  diff: '-a\n+b\n'
});

const bases = {
  desk: 'http://localhost:5000',
  story: 'http://localhost:6000/'
};

describe('beforeUrl', () => {
  it.each([
    ['a desk route', {}, 'http://localhost:5000/#/queue'],
    [
      'a desk route with a query',
      { before: { desk: '#/queue/all/COD-3', query: 'empty' } },
      'http://localhost:5000/?empty#/queue/all/COD-3'
    ],
    [
      'a query with a leading ?',
      { before: { desk: '#/queue', query: '?empty' } },
      'http://localhost:5000/?empty#/queue'
    ],
    [
      'a story, trailing slash trimmed',
      { before: { story: 'shared-ui-button--primary' } },
      'http://localhost:6000/iframe.html?id=shared-ui-button--primary&viewMode=story'
    ]
  ])('%s', (_name, extra, expected) => {
    expect(beforeUrl(ui(extra), bases)).toBe(expected);
  });
});

describe('afterUrl', () => {
  it.each([
    [
      {},
      'http://localhost:7000',
      'http://localhost:7000/?area=desk&file=queue.tsx'
    ],
    [
      { area: 'cms', after: 'my-card.tsx' },
      'http://localhost:7000/',
      'http://localhost:7000/?area=cms&file=my-card.tsx'
    ]
  ])('%j at %s', (extra, base, expected) => {
    expect(afterUrl(ui(extra), base)).toBe(expected);
  });
});

describe('viewportOf', () => {
  it.each([
    ['desktop by default', {}, { width: 1280, height: 800 }],
    ['the phone size when asked', { phone: true }, { width: 390, height: 844 }]
  ])('%s', (_name, extra, expected) => {
    expect(viewportOf(ui(extra))).toEqual(expected);
  });
});

describe('cardRow', () => {
  it('maps a ui card with its stored paths and no diff', () => {
    expect(
      cardRow(ui({ wild: true }), '2026-12-19', {
        before: '2026-12-19/COD-1-before.png',
        after: null
      })
    ).toEqual({
      ticket: 'COD-1',
      reel_on: '2026-12-19',
      kind: 'ui',
      area: 'desk',
      wild: true,
      title: common.title,
      why: common.why,
      before_path: '2026-12-19/COD-1-before.png',
      after_path: null,
      diff: null
    });
  });

  it('maps a code card with its diff and no images', () => {
    expect(
      cardRow(code, '2026-12-19', { before: null, after: null })
    ).toMatchObject({
      ticket: 'COD-3',
      kind: 'code',
      wild: false,
      before_path: null,
      after_path: null,
      diff: '-a\n+b\n'
    });
  });
});

describe('serversNeeded', () => {
  const desk = ui({});
  const story = ui({
    ticket: 'COD-2',
    before: { story: 'shared-ui-button--primary' }
  });

  it.each([
    ['no cards', [], { desk: false, story: false, shots: false }],
    ['a code card only', [code], { desk: false, story: false, shots: false }],
    ['a desk card', [desk, code], { desk: true, story: false, shots: true }],
    ['a story card', [story], { desk: false, story: true, shots: true }],
    ['both', [desk, story], { desk: true, story: true, shots: true }]
  ])('%s', (_name, cards, expected) => {
    expect(serversNeeded(cards)).toEqual(expected);
  });
});

describe('plan table', () => {
  it.each([
    [ui({}), 'desk #/queue'],
    [ui({ before: { desk: '#/queue', query: 'empty' } }), 'desk ?empty#/queue'],
    [ui({ before: { story: 'a--b' } }), 'story a--b'],
    [code, '—']
  ])('describes the before target %#', (card, expected) => {
    expect(beforeTarget(card)).toBe(expected);
  });

  it.each([
    [ui({}), ['COD-1', 'ui', 'desk', 'desk #/queue', 'queue.tsx', 'desktop']],
    [
      ui({ phone: true }),
      ['COD-1', 'ui', 'desk', 'desk #/queue', 'queue.tsx', 'phone']
    ],
    [code, ['COD-3', 'code', 'desk', '—', '—', '—']]
  ])('has a row %#', (card, expected) => {
    expect(cardTableRow(card)).toEqual(expected);
  });

  it('counts two images per ui card', () => {
    expect(imageCount([ui({}), ui({ ticket: 'COD-2' }), code])).toBe(4);
  });
});
