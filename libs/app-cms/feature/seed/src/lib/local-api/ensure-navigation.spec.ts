import { fakePayload } from '@codeware/shared/util/testing/payload';

import { ensureNavigation } from './ensure-navigation';

type Item = {
  id?: string;
  reference?: { relationTo: 'pages'; value: number };
  appearance?: 'link' | 'button';
  type?: 'link' | 'group';
  label?: string;
  children?: Array<{
    id?: string;
    reference?: { relationTo: 'pages'; value: number };
  }>;
};

/** The items a write carries, as the spec's loose rows; a write without them fails the spec */
const itemsOf = (data: object): Array<Item> => {
  if (!('items' in data) || !Array.isArray(data.items)) {
    throw new Error('a navigation write without items');
  }
  return data.items;
};

/** A Payload holding one tenant's navigation, recording what is written. */
const payloadWith = (stored: Array<Item> | null) => {
  const calls = {
    create: 0,
    created: [] as Array<Item>,
    update: [] as Array<Array<Item>>
  };
  const payload = fakePayload({
    find: async () =>
      stored === null
        ? { totalDocs: 0, docs: [] }
        : { totalDocs: 1, docs: [{ id: 9, items: stored }] },
    update: async ({ data }) => {
      calls.update.push(itemsOf(data));
      return {};
    },
    create: async ({ data }) => {
      calls.create += 1;
      calls.created = itemsOf(data);
      return { id: 10 };
    }
  });
  return { payload, calls };
};

const options = { locale: 'en' as const, transactionID: undefined };
const page = (value: number) => ({
  reference: { relationTo: 'pages' as const, value }
});

/** A link row as Payload reads it: the group's `children` comes back empty */
const storedLink = (value: number, extra: Partial<Item> = {}): Item => ({
  id: `row-${value}`,
  type: 'link',
  ...page(value),
  ...extra,
  children: []
});

describe('ensureNavigation', () => {
  it('updates the existing navigation when every stored item is dangling', async () => {
    // The pages were deleted, so every row lost its reference. Falling through
    // to create would give the tenant a second navigation
    const { payload, calls } = payloadWith([{ id: 'a' }, { id: 'b' }]);

    await ensureNavigation(payload, { tenant: 1, items: [page(3)] }, options);

    expect(calls.create).toBe(0);
    expect(calls.update).toHaveLength(1);
    expect(calls.update[0].map((item) => item.reference?.value)).toEqual([3]);
  });

  it('drops a dangling item even when nothing new is added', async () => {
    const { payload, calls } = payloadWith([storedLink(3), { id: 'gone' }]);

    await ensureNavigation(payload, { tenant: 1, items: [page(3)] }, options);

    expect(calls.update[0].map((item) => item.reference?.value)).toEqual([3]);
  });

  it('writes nothing when the navigation already matches', async () => {
    const { payload, calls } = payloadWith([storedLink(3)]);

    await ensureNavigation(payload, { tenant: 1, items: [page(3)] }, options);

    expect(calls).toEqual({ create: 0, created: [], update: [] });
  });

  it('writes every kept link as a link and appends the new one', async () => {
    const { payload, calls } = payloadWith([storedLink(3), storedLink(4)]);

    await ensureNavigation(
      payload,
      { tenant: 1, items: [page(3), page(4), page(5)] },
      options
    );

    expect(calls.update).toHaveLength(1);
    expect(calls.update[0]).toMatchObject([
      { id: 'row-3', type: 'link', ...page(3) },
      { id: 'row-4', type: 'link', ...page(4) },
      { type: 'link', ...page(5) }
    ]);
  });

  it('creates one only when the tenant has none', async () => {
    const { payload, calls } = payloadWith(null);

    await ensureNavigation(payload, { tenant: 1, items: [page(3)] }, options);

    expect(calls.create).toBe(1);
  });

  it('carries the appearance and defaults it to a link', async () => {
    const { payload, calls } = payloadWith(null);

    await ensureNavigation(
      payload,
      { tenant: 1, items: [page(3), { ...page(4), appearance: 'button' }] },
      options
    );

    expect(calls.created.map((item) => item.appearance)).toEqual([
      'link',
      'button'
    ]);
  });

  it('leaves an existing item as it is unless the definition wins', async () => {
    // A stored `link` may be an editor's choice, so a normal apply keeps it
    const stored = [storedLink(3, { appearance: 'link' })];
    const wanted = [{ ...page(3), appearance: 'button' as const }];

    const normal = payloadWith(stored);
    await ensureNavigation(
      normal.payload,
      { tenant: 1, items: wanted },
      options
    );
    expect(normal.calls.update).toEqual([]);

    const fresh = payloadWith(stored);
    await ensureNavigation(
      fresh.payload,
      { tenant: 1, items: wanted },
      { ...options, definitionWins: true }
    );
    expect(fresh.calls.update[0].map((item) => item.appearance)).toEqual([
      'button'
    ]);
  });

  describe('groups', () => {
    const group = (...values: Array<number>) => ({
      label: 'Explore',
      children: values.map((value) => page(value))
    });
    const storedGroup = (...values: Array<number>) => ({
      type: 'group' as const,
      ...group(...values)
    });

    it('appends a group the navigation lacks', async () => {
      const { payload, calls } = payloadWith([storedLink(3)]);

      await ensureNavigation(
        payload,
        { tenant: 1, items: [page(3), group(4, 5)] },
        options
      );

      expect(calls.update[0]).toHaveLength(2);
      expect(calls.update[0][1]).toMatchObject({
        type: 'group',
        label: 'Explore'
      });
      expect(
        calls.update[0][1].children?.map((child) => child.reference?.value)
      ).toEqual([4, 5]);
    });

    it('matches a group by label and adds the links it lacks, keeping its own', async () => {
      // 9 is the editor's; 5 is stated and missing, as after a page was
      // deleted and made again
      const { payload, calls } = payloadWith([storedGroup(4, 9)]);

      await ensureNavigation(
        payload,
        { tenant: 1, items: [group(4, 5)] },
        options
      );

      expect(calls.update).toHaveLength(1);
      expect(
        calls.update[0][0].children?.map((child) => child.reference?.value)
      ).toEqual([4, 9, 5]);
    });

    it('writes nothing when a matched group already holds every stated link', async () => {
      const { payload, calls } = payloadWith([storedGroup(4, 5)]);

      await ensureNavigation(
        payload,
        { tenant: 1, items: [group(4)] },
        options
      );

      expect(calls.update).toEqual([]);
    });

    it('drops a child whose page is gone, and the group once none is left', async () => {
      const { payload, calls } = payloadWith([
        {
          type: 'group',
          label: 'Explore',
          children: [page(4), { id: 'gone' }]
        },
        { type: 'group', label: 'Empty', children: [{ id: 'gone' }] }
      ]);

      await ensureNavigation(
        payload,
        { tenant: 1, items: [group(4)] },
        options
      );

      expect(calls.update).toHaveLength(1);
      expect(calls.update[0]).toHaveLength(1);
      expect(
        calls.update[0][0].children?.map((child) => child.reference?.value)
      ).toEqual([4]);
    });

    it('removes a stored group with no children even when nothing else changes', async () => {
      const { payload, calls } = payloadWith([
        storedLink(3),
        { type: 'group', label: 'Empty' }
      ]);

      await ensureNavigation(payload, { tenant: 1, items: [page(3)] }, options);

      expect(calls.update).toHaveLength(1);
      expect(calls.update[0]).toHaveLength(1);
    });

    it('replaces a matched groups links when the definition wins', async () => {
      const { payload, calls } = payloadWith([storedGroup(4)]);

      await ensureNavigation(
        payload,
        { tenant: 1, items: [group(5, 6)] },
        { ...options, definitionWins: true }
      );

      expect(calls.update).toHaveLength(1);
      expect(
        calls.update[0][0].children?.map((child) => child.reference?.value)
      ).toEqual([5, 6]);
    });
  });
});
