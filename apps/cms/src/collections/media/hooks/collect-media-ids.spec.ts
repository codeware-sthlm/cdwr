import type { Block, Field } from 'payload';

import { collectMediaIds } from './collect-media-ids';

const cardBlock = {
  slug: 'card',
  fields: [{ name: 'image', type: 'upload', relationTo: 'media' }]
} as unknown as Block;

const cases: {
  name: string;
  fields: unknown[];
  data: unknown;
  blocks?: Block[];
  expected: (number | string)[];
}[] = [
  {
    name: 'single upload',
    fields: [{ name: 'img', type: 'upload', relationTo: 'media' }],
    data: { img: 1 },
    expected: [1]
  },
  {
    name: 'populated object',
    fields: [{ name: 'img', type: 'upload', relationTo: 'media' }],
    data: { img: { id: 2, filename: 'a.png' } },
    expected: [2]
  },
  {
    name: 'null and missing values',
    fields: [
      { name: 'a', type: 'upload', relationTo: 'media' },
      { name: 'b', type: 'relationship', relationTo: 'media', hasMany: true }
    ],
    data: { a: null },
    expected: []
  },
  {
    name: 'a virtual field filled on read',
    fields: [
      {
        name: 'files',
        type: 'relationship',
        relationTo: 'media',
        hasMany: true,
        virtual: true
      }
    ],
    data: { files: [4, 5] },
    expected: []
  },
  {
    name: 'relationship to another collection',
    fields: [{ name: 'p', type: 'relationship', relationTo: 'pages' }],
    data: { p: 5 },
    expected: []
  },
  {
    name: 'hasMany mixing ids and objects',
    fields: [
      {
        name: 'files',
        type: 'relationship',
        relationTo: 'media',
        hasMany: true
      }
    ],
    data: { files: [1, { id: 2 }, null] },
    expected: [1, 2]
  },
  {
    name: 'polymorphic keeps only media',
    fields: [
      {
        name: 'any',
        type: 'relationship',
        relationTo: ['media', 'pages'],
        hasMany: true
      }
    ],
    data: {
      any: [
        { relationTo: 'media', value: 3 },
        { relationTo: 'pages', value: 4 },
        { relationTo: 'media', value: { id: 5 } }
      ]
    },
    expected: [3, 5]
  },
  {
    name: 'group',
    fields: [
      {
        name: 'g',
        type: 'group',
        fields: [{ name: 'img', type: 'upload', relationTo: 'media' }]
      }
    ],
    data: { g: { img: 1 } },
    expected: [1]
  },
  {
    name: 'array rows',
    fields: [
      {
        name: 'items',
        type: 'array',
        fields: [{ name: 'img', type: 'upload', relationTo: 'media' }]
      }
    ],
    data: { items: [{ img: 1 }, { img: 2 }, {}] },
    expected: [1, 2]
  },
  {
    name: 'inline blocks matched by blockType',
    fields: [
      {
        name: 'layout',
        type: 'blocks',
        blocks: [
          {
            slug: 'hero',
            fields: [{ name: 'img', type: 'upload', relationTo: 'media' }]
          },
          {
            slug: 'other',
            fields: [{ name: 'img', type: 'upload', relationTo: 'media' }]
          }
        ]
      }
    ],
    data: {
      layout: [
        { blockType: 'hero', img: 1 },
        { blockType: 'unknown', img: 9 }
      ]
    },
    expected: [1]
  },
  {
    name: 'blockReferences resolved from global blocks',
    fields: [
      { name: 'layout', type: 'blocks', blockReferences: ['card'], blocks: [] }
    ],
    data: { layout: [{ blockType: 'card', image: 7 }] },
    blocks: [cardBlock],
    expected: [7]
  },
  {
    name: 'named tab nests, unnamed tab does not',
    fields: [
      {
        type: 'tabs',
        tabs: [
          {
            name: 'seo',
            fields: [{ name: 'image', type: 'upload', relationTo: 'media' }]
          },
          {
            label: 'Content',
            fields: [{ name: 'hero', type: 'upload', relationTo: 'media' }]
          }
        ]
      }
    ],
    data: { seo: { image: 1 }, hero: 2, image: 99 },
    expected: [1, 2]
  },
  {
    name: 'row and collapsible',
    fields: [
      {
        type: 'row',
        fields: [{ name: 'a', type: 'upload', relationTo: 'media' }]
      },
      {
        type: 'collapsible',
        label: 'x',
        fields: [{ name: 'b', type: 'upload', relationTo: 'media' }]
      }
    ],
    data: { a: 1, b: 2 },
    expected: [1, 2]
  },
  {
    name: 'rich text block nodes, nested',
    fields: [{ name: 'body', type: 'richText' }],
    data: {
      body: {
        root: {
          type: 'root',
          children: [
            {
              type: 'paragraph',
              children: [
                {
                  type: 'inlineBlock',
                  fields: { blockType: 'card', image: 4 }
                }
              ]
            },
            { type: 'block', fields: { blockType: 'card', image: { id: 5 } } },
            { type: 'block', fields: { blockType: 'missing', image: 8 } }
          ]
        }
      }
    },
    blocks: [cardBlock],
    expected: [4, 5]
  },
  {
    name: 'duplicates collapse',
    fields: [
      { name: 'a', type: 'upload', relationTo: 'media' },
      { name: 'b', type: 'upload', relationTo: 'media' }
    ],
    data: { a: 1, b: 1 },
    expected: [1]
  }
];

describe('collectMediaIds', () => {
  it.each(cases)('$name', ({ fields, data, blocks, expected }) => {
    expect(
      collectMediaIds(fields as unknown as Field[], data, blocks).sort()
    ).toEqual([...expected].sort());
  });
});
