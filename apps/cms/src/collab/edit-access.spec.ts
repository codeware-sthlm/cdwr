/** @jest-environment node */
import { createLocalReq, docAccessOperation } from 'payload';
import type { Payload } from 'payload';

import {
  fieldUpdateAllowed,
  resetEditAccess,
  resolveEditAccess
} from './edit-access';
import { ACCESS_CACHE_MS } from './room-access';

// ESM-only package the access and misc barrels pull in
jest.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: jest.fn()
}));
jest.mock('payload', () => ({
  createLocalReq: jest.fn(),
  docAccessOperation: jest.fn()
}));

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
    ['id', 'id', false],
    ['_status', '_status', false],
    ['createdAt', 'createdAt', false],
    ['updatedAt', 'updatedAt', false],
    ['updatedBy', 'updatedBy', false],
    ['tenant', 'tenant', false],
    ['a path made only of row ids', '#r1', false]
  ])('%s: %s', (_, path, expected) => {
    expect(fieldUpdateAllowed(fields, path)).toBe(expected);
  });

  it('allows everything when the collection allows every field', () => {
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
});

const payload = {
  auth: jest.fn(),
  collections: { pages: { config: { slug: 'pages' } } }
};

const user = { id: 3, name: 'Ada' };

const resolve = (collection = 'pages', id = '12', now?: number) =>
  resolveEditAccess(
    payload as unknown as Payload,
    new Headers(),
    collection,
    id,
    now
  );

beforeEach(() => {
  jest.resetAllMocks();
  resetEditAccess();
  payload.auth.mockResolvedValue({ user });
  jest.mocked(createLocalReq).mockResolvedValue({ user } as never);
  jest.mocked(docAccessOperation).mockResolvedValue({
    update: true,
    fields
  } as never);
});

describe('resolveEditAccess', () => {
  it('is null for a collection payload does not have', async () => {
    expect(await resolve('posts')).toBeNull();
    expect(payload.auth).not.toHaveBeenCalled();
  });

  it('is null without a user', async () => {
    payload.auth.mockResolvedValue({ user: null });

    expect(await resolve()).toBeNull();
    expect(docAccessOperation).not.toHaveBeenCalled();
  });

  it('is null when the user may not update the document', async () => {
    jest.mocked(docAccessOperation).mockResolvedValue({ fields } as never);

    expect(await resolve()).toBeNull();
  });

  it('is null when the access check throws', async () => {
    jest.mocked(docAccessOperation).mockRejectedValue(new Error('Forbidden'));

    expect(await resolve()).toBeNull();
  });

  it('asks as the user, about the document', async () => {
    await resolve();

    expect(createLocalReq).toHaveBeenCalledWith({ user }, payload);
    expect(docAccessOperation).toHaveBeenCalledWith({
      collection: payload.collections.pages,
      id: '12',
      req: { user }
    });
  });

  it('allows what the field permissions allow', async () => {
    const access = await resolve();

    expect(access?.allows('title')).toBe(true);
    expect(access?.allows('locked')).toBe(false);
    expect(access?.allows('tenant')).toBe(false);
  });

  it('trusts a grant for 30 s, then asks again', async () => {
    const start = 1_000_000;

    await resolve('pages', '12', start);
    await resolve('pages', '12', start + ACCESS_CACHE_MS - 1);
    expect(docAccessOperation).toHaveBeenCalledTimes(1);
    expect(payload.auth).toHaveBeenCalledTimes(1);

    await resolve('pages', '12', start + ACCESS_CACHE_MS + 1);
    expect(docAccessOperation).toHaveBeenCalledTimes(2);
  });

  it('keeps grants apart per session', async () => {
    const as = (cookie: string) =>
      resolveEditAccess(
        payload as unknown as Payload,
        new Headers({ cookie }),
        'pages',
        '12',
        1
      );

    await as('payload-token=a');
    payload.auth.mockResolvedValue({ user: null });

    expect(await as('payload-token=b')).toBeNull();
  });
});
