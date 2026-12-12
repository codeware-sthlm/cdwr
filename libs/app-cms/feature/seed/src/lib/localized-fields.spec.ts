import type { Block, Field } from 'payload';

import {
  hasLocalizedContent,
  localizedUpdate,
  matchesStatedCopy
} from './localized-fields';

const richText = (text: string) => ({
  root: { type: 'root', children: [{ type: 'paragraph', text }] }
});

const hero: Block = {
  slug: 'hero',
  fields: [
    { name: 'heading', type: 'text', localized: true },
    { name: 'media', type: 'upload', relationTo: 'media' }
  ]
};

const spacing: Block = {
  slug: 'spacing',
  fields: [{ name: 'size', type: 'select', options: ['sm', 'lg'] }]
};

const fields: Array<Field> = [
  { name: 'name', type: 'text', localized: true },
  { name: 'slug', type: 'text' },
  {
    type: 'tabs',
    tabs: [
      {
        label: 'Content',
        fields: [
          {
            name: 'layout',
            type: 'blocks',
            blocks: [],
            blockReferences: ['hero', 'spacing']
          }
        ]
      },
      {
        name: 'meta',
        fields: [
          { name: 'title', type: 'text', localized: true },
          { name: 'image', type: 'upload', relationTo: 'media' }
        ]
      }
    ]
  },
  {
    type: 'row',
    fields: [
      {
        name: 'itinerary',
        type: 'array',
        fields: [
          { name: 'title', type: 'text', localized: true },
          { name: 'description', type: 'richText', localized: true },
          { name: 'places', type: 'relationship', relationTo: 'places' }
        ]
      }
    ]
  },
  {
    name: 'included',
    type: 'array',
    localized: true,
    fields: [{ name: 'item', type: 'text' }]
  }
];

const current = {
  id: 7,
  name: 'Home',
  slug: 'home',
  layout: [
    { id: 'a', blockType: 'hero', heading: 'Welcome', media: 3 },
    { id: 'b', blockType: 'spacing', size: 'lg' }
  ],
  meta: { title: 'Home page', image: 4 },
  itinerary: [
    { id: 'd1', title: 'Day one', description: richText('Walk'), places: [1] },
    { id: 'd2', title: 'Day two', description: richText('Rest'), places: [2] }
  ],
  included: [{ id: 'i1', item: 'Lunch' }]
};

const twin = {
  name: 'Hem',
  slug: 'home',
  layout: [
    { blockType: 'hero', heading: 'Välkommen', media: 3 },
    { blockType: 'spacing', size: 'lg' }
  ],
  meta: { title: 'Startsidan', image: 4 },
  itinerary: [
    { title: 'Dag ett', description: richText('Promenad'), places: [1] },
    { title: 'Dag två', description: richText('Vila'), places: [2] }
  ],
  included: [{ item: 'Lunch' }, { item: 'Fika' }]
};

describe('localizedUpdate', () => {
  const blocks = [hero, spacing];

  it('copies localized values into the existing rows, keeping their ids', () => {
    expect(localizedUpdate(fields, current, twin, blocks)).toEqual({
      name: 'Hem',
      layout: [
        { id: 'a', blockType: 'hero', heading: 'Välkommen', media: 3 },
        { id: 'b', blockType: 'spacing', size: 'lg' }
      ],
      meta: { title: 'Startsidan', image: 4 },
      itinerary: [
        {
          id: 'd1',
          title: 'Dag ett',
          description: richText('Promenad'),
          places: [1]
        },
        {
          id: 'd2',
          title: 'Dag två',
          description: richText('Vila'),
          places: [2]
        }
      ],
      included: [{ item: 'Lunch' }, { item: 'Fika' }]
    });
  });

  it('leaves out fields with nothing localized', () => {
    const update = localizedUpdate(fields, current, twin, blocks);

    expect(update).not.toHaveProperty('slug');
    expect(update).not.toHaveProperty('id');
  });

  it('writes a localized value even when it reads the same in both locales', () => {
    expect(
      localizedUpdate(fields, current, { ...twin, name: 'Home' }, blocks)
    ).toHaveProperty('name', 'Home');
  });

  it('never writes the main locale copy for a value the twin leaves out', () => {
    const { meta: _meta, ...withoutMeta } = twin;
    const update = localizedUpdate(
      fields,
      current,
      { ...withoutMeta, name: undefined },
      blocks
    );

    expect(update).not.toHaveProperty('name');
    expect(update).not.toHaveProperty('meta');
  });

  it('keeps a row whose block is no longer the one the twin states', () => {
    const edited = {
      ...current,
      layout: [{ id: 'x', blockType: 'spacing', size: 'sm' }, ...current.layout]
    };

    // Shifted by one, no row matches its twin, so the layout is not written
    expect(localizedUpdate(fields, edited, twin, blocks)).not.toHaveProperty(
      'layout'
    );
  });

  it('resolves blocks stated inline as well as by reference', () => {
    const inline: Array<Field> = [
      { name: 'layout', type: 'blocks', blocks: [hero] }
    ];

    expect(
      localizedUpdate(
        inline,
        { layout: current.layout.slice(0, 1) },
        { layout: twin.layout.slice(0, 1) }
      )
    ).toEqual({
      layout: [{ id: 'a', blockType: 'hero', heading: 'Välkommen', media: 3 }]
    });
  });
});

describe('matchesStatedCopy', () => {
  const blocks = [hero, spacing];
  const { id: _id, ...stated } = current;
  const statedRows = stated.itinerary.map(({ id: _rowId, ...day }) => day);
  const main = { ...stated, itinerary: statedRows };

  it('holds while the document has the copy the definition states', () => {
    expect(matchesStatedCopy(fields, current, main, blocks)).toBe(true);
  });

  it('sees rows an editor reordered, even of the same kind', () => {
    const reordered = {
      ...current,
      itinerary: [...current.itinerary].reverse()
    };

    expect(matchesStatedCopy(fields, reordered, main, blocks)).toBe(false);
  });

  it.each([
    ['a top-level field', { name: 'Start' }],
    ['a named tab', { meta: { title: 'Front page', image: 4 } }],
    [
      'a block',
      {
        layout: [
          { id: 'a', blockType: 'hero', heading: 'Hello', media: 3 },
          current.layout[1]
        ]
      }
    ],
    ['a list of another length', { itinerary: current.itinerary.slice(1) }]
  ])('sees copy an editor changed in %s', (_where, edit) => {
    expect(
      matchesStatedCopy(fields, { ...current, ...edit }, main, blocks)
    ).toBe(false);
  });

  it('compares only stated strings', () => {
    expect(
      matchesStatedCopy(
        fields,
        current,
        { ...main, name: undefined, itinerary: undefined },
        blocks
      )
    ).toBe(true);
  });
});

describe('hasLocalizedContent', () => {
  const blocks = [hero, spacing];

  it('reads a locale nobody has written as empty', () => {
    expect(
      hasLocalizedContent(
        fields,
        {
          slug: 'home',
          name: null,
          layout: [
            { id: 'a', blockType: 'hero', heading: null, media: 3 },
            { id: 'b', blockType: 'spacing', size: 'lg' }
          ],
          meta: { title: null, image: 4 },
          itinerary: [{ id: 'd1', title: null, places: [1] }],
          included: []
        },
        blocks
      )
    ).toBe(false);
  });

  it.each([
    ['a top-level field', { name: 'Hem' }],
    [
      'a block',
      { layout: [{ id: 'a', blockType: 'hero', heading: 'Välkommen' }] }
    ],
    ['a named tab', { meta: { title: 'Startsidan' } }],
    ['an array row', { itinerary: [{ id: 'd1', title: 'Dag ett' }] }],
    ['a localized array', { included: [{ item: 'Fika' }] }]
  ])('sees copy an editor wrote in %s', (_where, doc) => {
    expect(hasLocalizedContent(fields, doc, blocks)).toBe(true);
  });
});
