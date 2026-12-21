import {
  EDIT_DEBOUNCE_MS,
  EDIT_RETRY_MS,
  type EditMessage,
  type FormStateLike,
  RICH_TEXT_QUIET_MS,
  type ServerMessage
} from '@codeware/app-cms/util/collab';

import { type EditSyncDeps, createEditSync } from './create-edit-sync';

const ME = 'tab-me';
const OTHER = 'tab-other';
const peer = { id: '1', name: 'Ann', color: '#fff' };

type Row = { id: string; text?: string; loading?: boolean };

/** A form state with a title, a rich text body and a `layout` array. */
const form = (
  opts: { title?: string; body?: unknown; layout?: Row[] } = {}
): FormStateLike => {
  const layout = opts.layout ?? [];
  const state: FormStateLike = {
    id: { value: 'doc' },
    title: { value: opts.title ?? 'a' },
    body: { value: opts.body ?? { root: { children: [] } } },
    layout: {
      value: layout.length,
      rows: layout.map((row) => ({ id: row.id, isLoading: row.loading }))
    }
  };
  layout.forEach((row, i) => {
    state[`layout.${i}.id`] = { value: row.id };
    if (!row.loading) {
      state[`layout.${i}.text`] = { value: row.text ?? `t-${row.id}` };
    }
  });
  return state;
};

const remote = (message: Record<string, unknown>): ServerMessage =>
  // The messages are built by the tests, so their shape is the schema's
  ({ from: peer, at: 0, locale: null, ...message }) as ServerMessage;

// The test environment has no `Response`; the sync reads `ok` and `status`
const respond = (status: number) =>
  ({ ok: status >= 200 && status < 300, status }) as Response;

const setup = (overrides: Partial<EditSyncDeps> = {}) => {
  const post = jest.fn(
    async (_message: EditMessage): Promise<Response | null> => respond(200)
  );
  const calls = {
    update: jest.fn(),
    addRow: jest.fn(),
    moveRow: jest.fn(),
    removeRow: jest.fn(),
    setModified: jest.fn()
  };
  const hasFocus = jest.fn((_path: string) => false);
  const sync = createEditSync({
    tab: ME,
    locale: null,
    post,
    form: calls,
    hasFocus,
    ...overrides
  });
  const posted = () => post.mock.calls.map(([message]) => message);
  return { sync, post, posted, calls, hasFocus };
};

const advance = (ms: number) => jest.advanceTimersByTimeAsync(ms);

/** Debounce plus the batched flush that follows it. */
const settle = () => advance(EDIT_DEBOUNCE_MS + 1);

describe('createEditSync', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  describe('sending a field', () => {
    it('sends the latest value once after the debounce, not the seed', async () => {
      const { sync, posted } = setup();
      sync.update(form({ title: 'a' }));
      await settle();
      expect(posted()).toEqual([]);

      sync.update(form({ title: 'ab' }));
      await advance(100);
      sync.update(form({ title: 'abc' }));
      await advance(EDIT_DEBOUNCE_MS - 1);
      expect(posted()).toEqual([]);
      await advance(2);
      expect(posted()).toEqual([
        {
          type: 'edit',
          tab: ME,
          seq: 1,
          locale: null,
          changes: [{ path: 'title', value: 'abc' }]
        }
      ]);

      // Unchanged form updates send nothing more
      sync.update(form({ title: 'abc' }));
      await settle();
      expect(posted()).toHaveLength(1);
    });

    it('batches fields that are due together into one edit', async () => {
      const { sync, posted } = setup();
      sync.update(form({ title: 'a', body: { root: { n: 1 } } }));
      const state = form({ title: 'b' });
      sync.update(state);
      await advance(10);
      sync.update(form({ title: 'b', body: { root: { n: 1 } } }));
      await settle();
      expect(posted()).toHaveLength(1);
    });

    it('carries the locale', async () => {
      const { sync, posted } = setup({ locale: 'sv' });
      sync.update(form({ title: 'a' }));
      sync.update(form({ title: 'b' }));
      await settle();
      expect(posted()[0]).toMatchObject({ locale: 'sv' });
    });

    it('splits more than 100 changes over several edits', async () => {
      const { sync, posted } = setup();
      const many = (suffix: string): FormStateLike =>
        Object.fromEntries(
          Array.from({ length: 150 }, (_, i) => [
            `f${i}`,
            { value: `${i}${suffix}` }
          ])
        );
      sync.update(many(''));
      sync.update(many('x'));
      await settle();
      const sizes = posted().map((m) =>
        m.type === 'edit' ? m.changes.length : 0
      );
      expect(sizes).toEqual([100, 50]);
    });
  });

  describe('applying a remote field', () => {
    it('sets the value and marks the form modified without echoing it', async () => {
      const { sync, posted, calls } = setup();
      sync.update(form({ title: 'a' }));
      sync.receive(
        remote({
          type: 'edit',
          tab: OTHER,
          seq: 1,
          changes: [{ path: 'title', value: 'theirs' }]
        })
      );
      expect(calls.update).toHaveBeenCalledWith({
        path: 'title',
        value: 'theirs'
      });
      expect(calls.setModified).toHaveBeenCalled();

      // A render that still shows the old value, then one that has caught up
      sync.update(form({ title: 'a' }));
      sync.update(form({ title: 'theirs' }));
      await settle();
      expect(posted()).toEqual([]);
    });

    it('still sends a genuine edit made after the remote one', async () => {
      const { sync, posted } = setup();
      sync.update(form({ title: 'a' }));
      sync.receive(
        remote({
          type: 'edit',
          tab: OTHER,
          seq: 1,
          changes: [{ path: 'title', value: 'theirs' }]
        })
      );
      sync.update(form({ title: 'theirs' }));
      sync.update(form({ title: 'mine' }));
      await settle();
      expect(posted()).toHaveLength(1);
    });

    it('does not send a local edit it replaced before the debounce ended', async () => {
      const { sync, posted } = setup();
      sync.update(form({ title: 'a' }));
      sync.update(form({ title: 'typing' }));
      sync.receive(
        remote({
          type: 'edit',
          tab: OTHER,
          seq: 1,
          changes: [{ path: 'title', value: 'theirs' }]
        })
      );
      await settle();
      expect(posted()).toEqual([]);
    });

    it('ignores messages of another locale', () => {
      const { sync, calls } = setup({ locale: 'sv' });
      sync.update(form());
      sync.receive(
        remote({
          type: 'edit',
          tab: OTHER,
          seq: 1,
          locale: 'en',
          changes: [{ path: 'title', value: 'x' }]
        })
      );
      sync.receive(
        remote({
          type: 'edit',
          tab: OTHER,
          seq: 2,
          locale: null,
          changes: [{ path: 'title', value: 'x' }]
        })
      );
      expect(calls.update).not.toHaveBeenCalled();
    });

    it('ignores a path with an unknown row', () => {
      const { sync, calls } = setup();
      sync.update(form({ layout: [{ id: 'a' }] }));
      sync.receive(
        remote({
          type: 'edit',
          tab: OTHER,
          seq: 1,
          changes: [{ path: 'layout.#zzz.text', value: 'x' }]
        })
      );
      expect(calls.update).not.toHaveBeenCalled();
    });

    it('finds a row field by its row id after the rows moved', () => {
      const { sync, calls } = setup();
      sync.update(form({ layout: [{ id: 'a' }, { id: 'b' }] }));
      sync.receive(
        remote({
          type: 'edit',
          tab: OTHER,
          seq: 1,
          changes: [{ path: 'layout.#b.text', value: 'x' }]
        })
      );
      expect(calls.update).toHaveBeenCalledWith({
        path: 'layout.1.text',
        value: 'x'
      });
    });
  });

  describe('own echo and held values', () => {
    const own = (seq: number, value: unknown) =>
      remote({
        type: 'edit',
        tab: ME,
        seq,
        changes: [{ path: 'title', value }]
      });
    const theirs = (seq: number, value: unknown) =>
      remote({
        type: 'edit',
        tab: OTHER,
        seq,
        changes: [{ path: 'title', value }]
      });

    it('holds a remote value while an own send is pending and drops it on our echo', async () => {
      const { sync, calls } = setup();
      sync.update(form({ title: 'a' }));
      sync.update(form({ title: 'mine' }));
      await settle();

      sync.receive(theirs(1, 'theirs'));
      expect(calls.update).not.toHaveBeenCalled();

      sync.receive(own(1, 'mine'));
      expect(calls.update).not.toHaveBeenCalled();

      // Later remote values apply again
      sync.receive(theirs(2, 'later'));
      expect(calls.update).toHaveBeenCalledWith({
        path: 'title',
        value: 'later'
      });
    });

    it('retries a failed send with a new seq, then gives up and applies the held value', async () => {
      const { sync, post, posted, calls } = setup();
      post.mockImplementation(async () => respond(503));
      sync.update(form({ title: 'a' }));
      sync.update(form({ title: 'mine' }));
      await settle();
      expect(posted()).toHaveLength(1);

      sync.receive(theirs(1, 'theirs'));
      expect(calls.update).not.toHaveBeenCalled();

      for (let retry = 1; retry <= 3; retry++) {
        await advance(EDIT_RETRY_MS);
        expect(posted()).toHaveLength(1 + retry);
      }
      expect(posted().map((m) => (m.type === 'edit' ? m.seq : 0))).toEqual([
        1, 2, 3, 4
      ]);
      expect(posted()[3]).toMatchObject({
        changes: [{ path: 'title', value: 'mine' }]
      });

      await advance(EDIT_RETRY_MS * 3);
      expect(posted()).toHaveLength(4);
      expect(calls.update).toHaveBeenCalledWith({
        path: 'title',
        value: 'theirs'
      });
    });

    it('retries after a network error', async () => {
      const { sync, post, posted } = setup();
      post.mockImplementationOnce(async () => null);
      sync.update(form({ title: 'a' }));
      sync.update(form({ title: 'mine' }));
      await settle();
      await advance(EDIT_RETRY_MS);
      expect(posted()).toHaveLength(2);
    });

    it.each([403, 413])('gives up at once on a %s', async (status) => {
      const { sync, post, posted, calls } = setup();
      post.mockImplementation(async () => respond(status));
      sync.update(form({ title: 'a' }));
      sync.update(form({ title: 'mine' }));
      await settle();
      sync.receive(theirs(1, 'theirs'));
      await advance(EDIT_RETRY_MS * 4);
      expect(posted()).toHaveLength(1);
      expect(calls.update).toHaveBeenCalledWith({
        path: 'title',
        value: 'theirs'
      });
    });
  });

  describe('rich text', () => {
    const rich = (n: number) => ({ root: { children: [], n } });

    it('is sent after a quiet period', async () => {
      const { sync, posted } = setup();
      sync.update(form({ body: rich(0) }));
      sync.update(form({ body: rich(1) }));
      await settle();
      expect(posted()).toEqual([]);
      await advance(RICH_TEXT_QUIET_MS);
      expect(posted()).toHaveLength(1);
    });

    it('is sent when the field loses focus', async () => {
      const { sync, posted } = setup();
      sync.update(form({ body: rich(0) }));
      sync.update(form({ body: rich(1) }));
      sync.blur('body');
      await advance(1);
      expect(posted()).toEqual([
        expect.objectContaining({
          type: 'edit',
          changes: [{ path: 'body', value: rich(1) }]
        })
      ]);
    });

    it('applies a remote value on blur when focus is inside, with the initial value', async () => {
      const { sync, calls, hasFocus, posted } = setup();
      hasFocus.mockReturnValue(true);
      sync.update(form({ body: rich(0) }));
      sync.receive(
        remote({
          type: 'edit',
          tab: OTHER,
          seq: 1,
          changes: [{ path: 'body', value: rich(5) }]
        })
      );
      expect(calls.update).not.toHaveBeenCalled();
      await advance(RICH_TEXT_QUIET_MS * 2);
      expect(posted()).toEqual([]);

      hasFocus.mockReturnValue(false);
      sync.blur('body');
      expect(calls.update).toHaveBeenCalledWith({
        path: 'body',
        value: rich(5),
        initialValue: rich(5)
      });
    });

    it('applies a remote value at once when focus is elsewhere', () => {
      const { sync, calls } = setup();
      sync.update(form({ body: rich(0) }));
      sync.receive(
        remote({
          type: 'edit',
          tab: OTHER,
          seq: 1,
          changes: [{ path: 'body', value: rich(5) }]
        })
      );
      expect(calls.update).toHaveBeenCalledWith({
        path: 'body',
        value: rich(5),
        initialValue: rich(5)
      });
    });

    it('keeps what the user typed over a value held aside', async () => {
      const { sync, calls, hasFocus, posted } = setup();
      hasFocus.mockReturnValue(true);
      sync.update(form({ body: rich(0) }));
      sync.receive(
        remote({
          type: 'edit',
          tab: OTHER,
          seq: 1,
          changes: [{ path: 'body', value: rich(5) }]
        })
      );
      sync.update(form({ body: rich(1) }));
      sync.blur('body');
      await advance(1);
      expect(posted()).toHaveLength(1);
      expect(calls.update).not.toHaveBeenCalled();
    });
  });

  describe('rows', () => {
    it('adds a remote row with the sender row id and applies its values once loaded', async () => {
      const { sync, calls, posted } = setup();
      sync.update(form({ layout: [{ id: 'a' }] }));
      sync.receive(
        remote({
          type: 'row-add',
          tab: OTHER,
          seq: 1,
          path: 'layout',
          rowId: 'r9',
          after: 'a',
          blockType: null,
          values: { text: 'hello' }
        })
      );
      expect(calls.addRow).toHaveBeenCalledWith({
        path: 'layout',
        rowIndex: 1,
        rowId: 'r9',
        blockType: null
      });

      sync.update(form({ layout: [{ id: 'a' }, { id: 'r9', loading: true }] }));
      expect(calls.update).not.toHaveBeenCalled();

      sync.update(form({ layout: [{ id: 'a' }, { id: 'r9', text: '' }] }));
      expect(calls.update).toHaveBeenCalledWith({
        path: 'layout.1.text',
        value: 'hello'
      });

      sync.update(form({ layout: [{ id: 'a' }, { id: 'r9', text: 'hello' }] }));
      await settle();
      expect(posted()).toEqual([]);
    });

    it('adds a remote row first when it has no predecessor', () => {
      const { sync, calls } = setup();
      sync.update(form({ layout: [{ id: 'a' }] }));
      sync.receive(
        remote({
          type: 'row-add',
          tab: OTHER,
          seq: 1,
          path: 'layout',
          rowId: 'r9',
          after: null,
          blockType: 'hero',
          values: {}
        })
      );
      expect(calls.addRow).toHaveBeenCalledWith(
        expect.objectContaining({ rowIndex: 0, blockType: 'hero' })
      );
    });

    it('moves and removes remote rows by index', () => {
      const { sync, calls } = setup();
      sync.update(form({ layout: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }));
      sync.receive(
        remote({
          type: 'row-move',
          tab: OTHER,
          seq: 1,
          path: 'layout',
          rowId: 'c',
          after: null
        })
      );
      expect(calls.moveRow).toHaveBeenCalledWith({
        path: 'layout',
        moveFromIndex: 2,
        moveToIndex: 0
      });

      sync.receive(
        remote({
          type: 'row-remove',
          tab: OTHER,
          seq: 2,
          path: 'layout',
          rowId: 'b'
        })
      );
      expect(calls.removeRow).toHaveBeenCalledWith({
        path: 'layout',
        rowIndex: 2
      });
    });

    it('does not echo remote row changes', async () => {
      const { sync, posted } = setup();
      sync.update(form({ layout: [{ id: 'a' }, { id: 'b' }] }));
      sync.receive(
        remote({
          type: 'row-remove',
          tab: OTHER,
          seq: 1,
          path: 'layout',
          rowId: 'a'
        })
      );
      sync.update(form({ layout: [{ id: 'a' }, { id: 'b' }] }));
      sync.update(form({ layout: [{ id: 'b' }] }));
      await settle();
      expect(posted()).toEqual([]);
    });

    it('sends a local row add once the row has loaded, with its values', async () => {
      const { sync, posted } = setup();
      sync.update(form({ layout: [{ id: 'a' }] }));
      sync.update(form({ layout: [{ id: 'a' }, { id: 'n', loading: true }] }));
      await settle();
      expect(posted()).toEqual([]);

      sync.update(form({ layout: [{ id: 'a' }, { id: 'n', text: 'new' }] }));
      await settle();
      expect(posted()).toEqual([
        {
          type: 'row-add',
          tab: ME,
          seq: 1,
          locale: null,
          path: 'layout',
          rowId: 'n',
          after: 'a',
          blockType: null,
          values: { text: 'new' }
        }
      ]);
    });

    it('sends a local move and remove', async () => {
      const { sync, posted } = setup();
      sync.update(form({ layout: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }));
      sync.update(form({ layout: [{ id: 'a' }, { id: 'c' }] }));
      sync.update(form({ layout: [{ id: 'c' }, { id: 'a' }] }));
      await settle();
      expect(posted().map((m) => m.type)).toEqual(['row-remove', 'row-move']);
      expect(posted()[1]).toMatchObject({ rowId: 'a', after: 'c' });
    });

    it('leaves edits of a row that is not announced yet to its row add', async () => {
      const { sync, posted } = setup();
      sync.update(form({ layout: [{ id: 'a' }] }));
      // The second new row waits for the first, which is still loading
      sync.update(
        form({
          layout: [
            { id: 'a' },
            { id: 'n1', loading: true },
            { id: 'n2', text: 'x' }
          ]
        })
      );
      sync.update(
        form({
          layout: [
            { id: 'a' },
            { id: 'n1', loading: true },
            { id: 'n2', text: 'xy' }
          ]
        })
      );
      await settle();
      expect(posted()).toEqual([]);

      sync.update(
        form({
          layout: [
            { id: 'a' },
            { id: 'n1', text: 'one' },
            { id: 'n2', text: 'xy' }
          ]
        })
      );
      await settle();
      expect(posted().map((m) => m.type)).toEqual(['row-add', 'row-add']);
      expect(posted()[1]).toMatchObject({
        rowId: 'n2',
        after: 'n1',
        values: { text: 'xy' }
      });
    });
  });

  describe('dispose', () => {
    it('stops sending and applying', async () => {
      const { sync, posted, calls } = setup();
      sync.update(form({ title: 'a' }));
      sync.update(form({ title: 'b' }));
      sync.dispose();
      await settle();
      sync.receive(
        remote({
          type: 'edit',
          tab: OTHER,
          seq: 1,
          changes: [{ path: 'title', value: 'x' }]
        })
      );
      expect(posted()).toEqual([]);
      expect(calls.update).not.toHaveBeenCalled();
    });
  });
});
