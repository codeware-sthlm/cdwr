import { describe, expect, it } from 'vitest';

import { PROTECTED_ROOT_FIELDS, fieldUpdateAllowed } from './field-access';

const allowed = { update: true } as const;

/** A collection where `locked` and a block's `price` may not be updated */
const fields = {
  title: allowed,
  locked: {},
  seo: { update: true, fields: { description: allowed, canonical: {} } },
  layout: {
    update: true,
    fields: { id: allowed },
    blocks: {
      hero: { fields: { heading: allowed, image: {} } },
      offer: { fields: { heading: allowed, price: {} } },
      plain: true
    }
  },
  items: {
    update: true,
    fields: { label: allowed, secret: {} }
  },
  open: true,
  tenant: allowed,
  _status: allowed
} as const;

describe('fieldUpdateAllowed', () => {
  it.each([
    ['a plain field', 'title', true],
    ['a field that is denied', 'locked', false],
    ['a field the user may not read, or nobody knows', 'unknown', false],
    ['a field with every permission', 'open', true],
    ['below a field with every permission', 'open.anything.deep', true],
    ['a group member', 'seo.description', true],
    ['a denied group member', 'seo.canonical', false],
    ['an unknown group member', 'seo.other', false],
    ['an array row field', 'items.#r1.label', true],
    ['a denied array row field', 'items.#r1.secret', false],
    ['the array itself', 'items', true],
    ['a block field every block allows', 'layout.#b1.heading', true],
    ['a block field one block denies', 'layout.#b1.image', false],
    ['another block field one block denies', 'layout.#b1.price', false],
    [
      'a field only a block allowing everything may have',
      'layout.#b1.nothing',
      true
    ],
    ['a block row name', 'layout.#b1.blockName', true],
    ['an array row field the user may not read', 'items.#r1.hidden', false],
    ['a path made only of row ids', '#r1', false]
  ])('%s: %s', (_, path, expected) => {
    expect(fieldUpdateAllowed(fields, path)).toBe(expected);
  });

  it.each([...PROTECTED_ROOT_FIELDS])('refuses the protected %s', (name) => {
    expect(fieldUpdateAllowed(fields, name)).toBe(false);
    expect(fieldUpdateAllowed(true, name)).toBe(false);
  });

  it('allows everything but the protected fields when every field is allowed', () => {
    expect(fieldUpdateAllowed(true, 'title')).toBe(true);
    expect(fieldUpdateAllowed(true, 'id')).toBe(false);
  });

  it('allows a field below blocks that allow everything', () => {
    expect(
      fieldUpdateAllowed(
        { layout: { update: true, blocks: true } },
        'layout.#b1.heading'
      )
    ).toBe(true);
  });

  it.each([
    ['a row id', 'items.#r1.id'],
    ['a row block type', 'layout.#b1.blockType'],
    ['a row id of a nested row', 'layout.#b1.items.#r2.id'],
    ['a row index', 'items.0.label'],
    ['a numeric segment', 'seo.1'],
    ['an empty segment', 'items..label'],
    ['a trailing dot', 'title.']
  ])('refuses %s, also when every field is allowed', (_, path) => {
    expect(fieldUpdateAllowed(fields, path)).toBe(false);
    expect(fieldUpdateAllowed(true, path)).toBe(false);
  });

  it('allows a field named id that is not a row key', () => {
    expect(fieldUpdateAllowed(true, 'group.id')).toBe(true);
  });

  it('refuses an update-denied field kept in the form state, like managedBy', () => {
    expect(
      fieldUpdateAllowed({ managedBy: {}, title: allowed }, 'managedBy')
    ).toBe(false);
  });
});
