import { type Card, type UiCard, cardSchema } from './reel.schema';
import {
  MAX_SHOT_BYTES,
  afterUrl,
  beforeTarget,
  beforeUrl,
  cardRow,
  cardTableRow,
  imageCount,
  isMockupName,
  isPng,
  parseTickets,
  serversNeeded,
  sessionFileProblem,
  shotFile,
  shotsModeOf,
  splitByTickets,
  viewportOf
} from './shots.logic';

const common = {
  lane: 'desk',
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
      'http://localhost:7000/?lane=desk&file=queue.tsx'
    ],
    [
      { lane: 'site', after: 'my-card.tsx' },
      'http://localhost:7000/',
      'http://localhost:7000/?lane=site&file=my-card.tsx'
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
      lane: 'desk',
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

describe('shotsModeOf', () => {
  it.each([
    [{ render: false, store: false }, 'both'],
    [{ render: true, store: false }, 'render'],
    [{ render: false, store: true }, 'store'],
    [{ render: true, store: true }, null]
  ] as const)('maps %o to %s', (flags, expected) => {
    expect(shotsModeOf(flags)).toBe(expected);
  });
});

describe('parseTickets', () => {
  it.each([
    ['COD-1,COD-2', ['COD-1', 'COD-2']],
    [' COD-1 , COD-2 ,', ['COD-1', 'COD-2']],
    ['COD-1,COD-1', ['COD-1']],
    ['', []]
  ])('reads %j', (list, expected) => {
    expect(parseTickets(list)).toEqual(expected);
  });
});

describe('splitByTickets', () => {
  const other = ui({ ticket: 'COD-2' });
  const cards = [ui({}), other, code];

  it('allows the cards in the list and skips the rest', () => {
    const { allowed, skipped } = splitByTickets(cards, ['COD-1', 'COD-3']);
    expect(allowed.map((c) => c.ticket)).toEqual(['COD-1', 'COD-3']);
    expect(skipped.map((c) => c.ticket)).toEqual(['COD-2']);
  });

  it('skips every card for an empty list', () => {
    const { allowed, skipped } = splitByTickets(cards, []);
    expect(allowed).toEqual([]);
    expect(skipped).toHaveLength(3);
  });

  it('does not allow a card twice for a duplicate ticket', () => {
    const { allowed } = splitByTickets(cards, ['COD-1', 'COD-1']);
    expect(allowed.map((c) => c.ticket)).toEqual(['COD-1']);
  });

  it('skips a ticket that only looks like a listed one', () => {
    const { allowed } = splitByTickets(cards, ['COD-11']);
    expect(allowed).toEqual([]);
  });
});

describe('shotFile', () => {
  it('names the image the render writes and the store reads', () => {
    expect(shotFile('COD-1', 'before')).toBe('COD-1-before.png');
  });
});

describe('isPng', () => {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

  it('accepts the PNG signature', () => {
    expect(isPng(new Uint8Array([...signature, 0, 0]))).toBe(true);
  });

  it('refuses text, such as an env file', () => {
    expect(isPng(new TextEncoder().encode('AGENT_SUPABASE_URL=x'))).toBe(false);
  });

  it('refuses a file shorter than the signature', () => {
    expect(isPng(new Uint8Array(signature.slice(0, 4)))).toBe(false);
  });
});

describe('isMockupName', () => {
  it('accepts a plain .tsx file name', () => {
    expect(isMockupName('cod-1-after.tsx')).toBe(true);
  });

  it.each(['a/b.tsx', '../a.tsx', '..\\a.tsx', 'a..b.tsx', 'a.ts', '.tsx', ''])(
    'refuses %j',
    (name) => {
      expect(isMockupName(name)).toBe(false);
    }
  );
});

describe('sessionFileProblem', () => {
  it('passes a regular file within the cap', () => {
    expect(sessionFileProblem({ isFile: true, size: 10 }, 10)).toBeNull();
  });

  it('refuses anything but a regular file', () => {
    expect(sessionFileProblem({ isFile: false, size: 0 }, 10)).toBe(
      'not a regular file'
    );
  });

  it('refuses a file over the cap', () => {
    expect(
      sessionFileProblem(
        { isFile: true, size: MAX_SHOT_BYTES + 1 },
        MAX_SHOT_BYTES
      )
    ).toMatch(/over the \d+ byte cap/);
  });
});
