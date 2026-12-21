import {
  EDIT_BADGE_MS,
  EDIT_DEBOUNCE_MS,
  EDIT_RETRY_MS,
  type EditMessage,
  type FormStateLike,
  MAX_SYNC_BYTES,
  RICH_TEXT_QUIET_MS,
  SYNC_REPLY_FALLBACK_MS,
  type ServerMessage
} from '@codeware/app-cms/util/collab';

import { type EditSyncDeps, createEditSync } from './create-edit-sync';
import { createEditBadges } from './edit-badges';

const ME = 'tab-me';
const OTHER = 'tab-other';
const SELF_ID = 'me-id';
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
  const view = { modified: false, tabs: [ME, OTHER] };
  const notify = jest.fn();
  const badges = createEditBadges();
  const sync = createEditSync({
    tab: ME,
    locale: null,
    post,
    form: calls,
    hasFocus,
    selfId: () => SELF_ID,
    roomTabs: () => view.tabs,
    isModified: () => view.modified,
    badges,
    notify,
    ...overrides
  });
  const posted = () => post.mock.calls.map(([message]) => message);
  return { sync, post, posted, calls, hasFocus, view, notify, badges };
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

  describe('late join', () => {
    const requestIn = (messages: EditMessage[]) =>
      messages.flatMap((m) => (m.type === 'sync-request' ? [m] : []));

    const join = (overrides: Partial<EditSyncDeps> = {}) => {
      const ctx = setup(overrides);
      ctx.sync.update(form({ title: 'a', layout: [{ id: 'a' }] }));
      ctx.sync.streamReady();
      const [request] = requestIn(ctx.posted());
      return { ...ctx, requestId: request?.request ?? '' };
    };

    const reply = (
      request: string,
      extra: Record<string, unknown> = {}
    ): ServerMessage =>
      remote({
        type: 'sync-reply',
        tab: OTHER,
        request,
        to: ME,
        fields: [],
        rows: [],
        modified: true,
        ...extra
      });

    it('asks once, when the stream is open and the form is seeded', () => {
      const { sync, posted } = setup();
      sync.streamReady();
      expect(posted()).toEqual([]);
      sync.update({});
      expect(posted()).toEqual([]);

      sync.update(form());
      expect(requestIn(posted())).toEqual([
        expect.objectContaining({
          type: 'sync-request',
          tab: ME,
          locale: null,
          request: expect.stringMatching(/^[\w-]+$/)
        })
      ]);

      sync.streamReady();
      sync.update(form({ title: 'b' }));
      expect(requestIn(posted())).toHaveLength(1);
    });

    it('applies the first reply only, without echoing it', async () => {
      const { sync, posted, calls, requestId } = join();
      sync.receive(
        reply(requestId, { fields: [{ path: 'title', value: 'theirs' }] })
      );
      expect(calls.update).toHaveBeenCalledTimes(1);
      expect(calls.update).toHaveBeenCalledWith({
        path: 'title',
        value: 'theirs'
      });
      expect(calls.setModified).toHaveBeenCalledWith(true);

      sync.receive(
        reply(requestId, { fields: [{ path: 'title', value: 'second' }] })
      );
      expect(calls.update).toHaveBeenCalledTimes(1);

      sync.update(form({ title: 'theirs', layout: [{ id: 'a' }] }));
      await settle();
      expect(posted().map((m) => m.type)).toEqual(['sync-request']);
    });

    it('ignores a reply to another request or tab, or a late one', async () => {
      const { sync, calls, requestId } = join();
      const fields = [{ path: 'title', value: 'theirs' }];
      sync.receive(reply('other-request', { fields }));
      sync.receive(reply(requestId, { fields, to: 'tab-third' }));
      sync.receive(reply(requestId, { fields, locale: 'sv' }));
      expect(calls.update).not.toHaveBeenCalled();

      await advance(10_001);
      sync.receive(reply(requestId, { fields }));
      expect(calls.update).not.toHaveBeenCalled();
    });

    it('changes nothing when the reply matches the form', () => {
      const { sync, calls, requestId } = join();
      sync.receive(
        reply(requestId, { fields: [{ path: 'title', value: 'a' }] })
      );
      expect(calls.update).not.toHaveBeenCalled();
      expect(calls.setModified).not.toHaveBeenCalled();
    });

    it('applies rows first, then the values of the added rows once loaded', async () => {
      const { sync, posted, calls, requestId } = join();
      sync.receive(
        reply(requestId, {
          rows: [
            {
              path: 'layout',
              ids: [
                { id: 'a', blockType: null },
                { id: 'r9', blockType: null }
              ]
            }
          ],
          fields: [
            { path: 'layout.#r9.text', value: 'hello' },
            { path: 'layout.#a.text', value: 'changed' }
          ]
        })
      );
      expect(calls.addRow).toHaveBeenCalledWith({
        path: 'layout',
        rowIndex: 1,
        rowId: 'r9',
        blockType: null
      });
      expect(calls.update).toHaveBeenCalledWith({
        path: 'layout.0.text',
        value: 'changed'
      });
      expect(calls.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ value: 'hello' })
      );

      sync.update(
        form({
          layout: [
            { id: 'a', text: 'changed' },
            { id: 'r9', text: '' }
          ]
        })
      );
      expect(calls.update).toHaveBeenCalledWith({
        path: 'layout.1.text',
        value: 'hello'
      });

      sync.update(
        form({
          layout: [
            { id: 'a', text: 'changed' },
            { id: 'r9', text: 'hello' }
          ]
        })
      );
      await settle();
      expect(posted().map((m) => m.type)).toEqual(['sync-request']);
    });

    it('removes a row the reply does not have', () => {
      const { sync, calls, requestId } = join();
      sync.receive(reply(requestId, { rows: [{ path: 'layout', ids: [] }] }));
      expect(calls.removeRow).toHaveBeenCalledWith({
        path: 'layout',
        rowIndex: 0
      });
    });

    it('keeps a value that is pending locally', async () => {
      const { sync, calls, requestId } = join();
      sync.update(form({ title: 'mine', layout: [{ id: 'a' }] }));
      sync.receive(
        reply(requestId, { fields: [{ path: 'title', value: 'theirs' }] })
      );
      expect(calls.update).not.toHaveBeenCalled();
      await settle();
    });

    describe('answering', () => {
      const request = (extra: Record<string, unknown> = {}) =>
        remote({ type: 'sync-request', tab: OTHER, request: 'req1', ...extra });
      const replies = (messages: EditMessage[]) =>
        messages.flatMap((m) => (m.type === 'sync-reply' ? [m] : []));

      it('replies with the form state when modified', async () => {
        const { sync, posted, view } = setup();
        view.modified = true;
        sync.update(form({ title: 'mine', layout: [{ id: 'a' }] }));
        sync.receive(request());
        await advance(1);
        const [message] = replies(posted());
        expect(message).toMatchObject({
          type: 'sync-reply',
          tab: ME,
          locale: null,
          request: 'req1',
          to: OTHER,
          modified: true,
          rows: [{ path: 'layout', ids: [{ id: 'a', blockType: null }] }]
        });
        expect(message.fields).toEqual(
          expect.arrayContaining([
            { path: 'title', value: 'mine' },
            { path: 'layout.#a.text', value: 't-a' }
          ])
        );
        expect(message.fields.map(({ path }) => path)).not.toContain(
          'layout.#a.id'
        );
      });

      it('does not reply when the form is not modified', async () => {
        const { sync, posted } = setup();
        sync.update(form());
        sync.receive(request());
        await advance(SYNC_REPLY_FALLBACK_MS * 5);
        expect(replies(posted())).toEqual([]);
      });

      it('does not reply to its own request or to another locale', async () => {
        const { sync, posted, view } = setup({ locale: 'sv' });
        view.modified = true;
        sync.update(form());
        sync.receive(request({ tab: ME, locale: 'sv' }));
        sync.receive(request({ locale: 'en' }));
        await advance(SYNC_REPLY_FALLBACK_MS * 5);
        expect(replies(posted())).toEqual([]);
      });

      it('waits for its rank among the other tabs', async () => {
        const { sync, posted, view } = setup();
        view.modified = true;
        view.tabs = [ME, 'tab-a', 'tab-z', OTHER];
        sync.update(form());
        sync.receive(request());
        await advance(SYNC_REPLY_FALLBACK_MS - 1);
        expect(replies(posted())).toEqual([]);
        await advance(1);
        expect(replies(posted())).toHaveLength(1);
      });

      it('drops its reply when another tab answers first', async () => {
        const { sync, posted, view } = setup();
        view.modified = true;
        view.tabs = [ME, 'tab-a', OTHER];
        sync.update(form());
        sync.receive(request());
        await advance(SYNC_REPLY_FALLBACK_MS - 1);
        sync.receive(
          remote({
            type: 'sync-reply',
            tab: 'tab-a',
            request: 'req1',
            to: OTHER,
            fields: [],
            rows: [],
            modified: true
          })
        );
        await advance(SYNC_REPLY_FALLBACK_MS * 5);
        expect(replies(posted())).toEqual([]);
      });

      it('does not reply when the form turned clean meanwhile', async () => {
        const { sync, posted, view } = setup();
        view.modified = true;
        view.tabs = [ME, 'tab-a', OTHER];
        sync.update(form());
        sync.receive(request());
        view.modified = false;
        await advance(SYNC_REPLY_FALLBACK_MS * 5);
        expect(replies(posted())).toEqual([]);
      });

      it('does not reply with more than the server accepts', async () => {
        const { sync, posted, view } = setup();
        view.modified = true;
        sync.update(form({ title: 'x'.repeat(MAX_SYNC_BYTES) }));
        sync.receive(request());
        await advance(1);
        expect(replies(posted())).toEqual([]);
      });
    });
  });

  describe('saved', () => {
    const BOB = { id: '2', name: 'Bob', color: '#000' };
    const saved = (from: typeof BOB, versionId: string | number = 'v1') =>
      remote({ type: 'saved', versionId, from });
    const savedState = (
      applied: Record<string, number>,
      versionId: string | number = 'v1'
    ) => remote({ type: 'saved-state', tab: OTHER, versionId, applied });
    const savedStates = (messages: EditMessage[]) =>
      messages.flatMap((m) => (m.type === 'saved-state' ? [m] : []));

    describe('as the saving tab', () => {
      const theirs = (seq: number) =>
        remote({
          type: 'edit',
          tab: OTHER,
          seq,
          changes: [{ path: 'title', value: `t${seq}` }]
        });
      const own = { id: SELF_ID, name: 'Me', color: '#111' };

      it('posts what it had applied at submit, after its own saved message', () => {
        const { sync, posted } = setup();
        sync.update(form());
        sync.receive(theirs(3));
        sync.submitStarted();
        sync.receive(theirs(4));

        sync.receive(saved(BOB));
        expect(savedStates(posted())).toEqual([]);

        sync.receive(saved(own));
        expect(savedStates(posted())).toEqual([
          {
            type: 'saved-state',
            tab: ME,
            versionId: 'v1',
            applied: { [OTHER]: 3 }
          }
        ]);

        sync.receive(saved(own, 'v2'));
        expect(savedStates(posted())).toHaveLength(1);
      });

      it('posts nothing for a saved message without a submit', () => {
        const { sync, posted } = setup();
        sync.update(form());
        sync.receive(saved(own));
        expect(savedStates(posted())).toEqual([]);
      });

      it('posts nothing when the saved message comes too late', async () => {
        const { sync, posted } = setup();
        sync.update(form());
        sync.submitStarted();
        await advance(15_001);
        sync.receive(saved(own));
        expect(savedStates(posted())).toEqual([]);
      });

      it('does not toast about its own save', async () => {
        const { sync, notify } = setup();
        sync.update(form());
        sync.submitStarted();
        sync.receive(saved(own));
        await advance(5000);
        expect(notify).not.toHaveBeenCalled();
      });
    });

    describe('as a peer', () => {
      /** Own title sent as seq 1 and echoed back. */
      const sendOwnEdit = async (sync: ReturnType<typeof setup>['sync']) => {
        sync.update(form({ title: 'a' }));
        sync.update(form({ title: 'mine' }));
        await settle();
        sync.receive(
          remote({
            type: 'edit',
            tab: ME,
            seq: 1,
            changes: [{ path: 'title', value: 'mine' }]
          })
        );
      };

      it('turns clean when the saver had applied its latest send', async () => {
        const { sync, calls, notify } = setup();
        await sendOwnEdit(sync);
        sync.receive(saved(BOB));
        expect(notify).not.toHaveBeenCalled();
        sync.receive(savedState({ [ME]: 1 }));
        expect(calls.setModified).toHaveBeenCalledWith(false);
        expect(notify).toHaveBeenCalledTimes(1);
        expect(notify).toHaveBeenCalledWith('savedBy', 'Bob');

        await advance(5000);
        expect(notify).toHaveBeenCalledTimes(1);
      });

      it('stays modified when the saver had not applied its latest send', async () => {
        const { sync, calls, notify } = setup();
        await sendOwnEdit(sync);
        sync.receive(saved(BOB));
        sync.receive(savedState({ [ME]: 0 }));
        expect(calls.setModified).not.toHaveBeenCalled();
        expect(notify).toHaveBeenCalledWith('savedBefore', 'Bob');
      });

      it('stays modified with a change not sent yet', () => {
        const { sync, calls, notify } = setup();
        sync.update(form({ title: 'a' }));
        sync.update(form({ title: 'mine' }));
        sync.receive(saved(BOB));
        sync.receive(savedState({}));
        expect(calls.setModified).not.toHaveBeenCalled();
        expect(notify).toHaveBeenCalledWith('savedBefore', 'Bob');
      });

      it('takes a saver state that arrived before the saved message', async () => {
        const { sync, calls, notify } = setup();
        await sendOwnEdit(sync);
        sync.receive(savedState({ [ME]: 1 }));
        sync.receive(saved(BOB));
        expect(calls.setModified).toHaveBeenCalledWith(false);
        expect(notify).toHaveBeenCalledWith('savedBy', 'Bob');
      });

      it('ignores a saver state of another version', async () => {
        const { sync, notify } = setup();
        sync.update(form());
        sync.receive(saved(BOB));
        sync.receive(savedState({}, 'v2'));
        expect(notify).not.toHaveBeenCalled();
        await advance(3000);
        expect(notify).toHaveBeenCalledWith('savedBy', 'Bob');
      });

      it('tells without a saver state, and never clears modified', async () => {
        const { sync, calls, notify, view } = setup();
        sync.update(form());
        sync.receive(saved(BOB, 'v1'));
        await advance(2999);
        expect(notify).not.toHaveBeenCalled();
        await advance(1);
        expect(notify).toHaveBeenCalledWith('savedBy', 'Bob');

        view.modified = true;
        sync.receive(saved(BOB, 'v2'));
        await advance(3000);
        expect(notify).toHaveBeenLastCalledWith('savedBefore', 'Bob');
        expect(notify).toHaveBeenCalledTimes(2);
        expect(calls.setModified).not.toHaveBeenCalled();
      });
    });
  });

  describe('edit badges', () => {
    it('records the peer and local path of a remote edit for the badge window', async () => {
      const { sync, badges } = setup();
      sync.update(form({ layout: [{ id: 'a' }, { id: 'b' }] }));
      sync.receive(
        remote({
          type: 'edit',
          tab: OTHER,
          seq: 1,
          changes: [
            { path: 'title', value: 'x' },
            { path: 'layout.#b.text', value: 'y' }
          ]
        })
      );
      expect(badges.isEditing(peer.id, 'title', Date.now())).toBe(true);
      expect(badges.isEditing(peer.id, 'layout.1.text', Date.now())).toBe(true);
      expect(badges.isEditing(peer.id, 'layout.0.text', Date.now())).toBe(
        false
      );
      expect(badges.isEditing('someone-else', 'title', Date.now())).toBe(false);

      await advance(EDIT_BADGE_MS);
      expect(badges.isEditing(peer.id, 'title', Date.now())).toBe(true);
      await advance(1);
      expect(badges.isEditing(peer.id, 'title', Date.now())).toBe(false);
    });

    it('does not record the own echo or another locale', () => {
      const { sync, badges } = setup({ locale: 'sv' });
      sync.update(form());
      sync.receive(
        remote({
          type: 'edit',
          tab: ME,
          seq: 1,
          locale: 'sv',
          changes: [{ path: 'title', value: 'x' }]
        })
      );
      sync.receive(
        remote({
          type: 'edit',
          tab: OTHER,
          seq: 1,
          locale: 'en',
          changes: [{ path: 'title', value: 'x' }]
        })
      );
      expect(badges.isEditing(peer.id, 'title', Date.now())).toBe(false);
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
