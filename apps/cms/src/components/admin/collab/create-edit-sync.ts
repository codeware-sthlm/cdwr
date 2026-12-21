import {
  EDIT_DEBOUNCE_MS,
  EDIT_RETRY_MS,
  EDIT_SETTLE_MS,
  type EditChange,
  type EditMessage,
  type FieldsPermissions,
  type FormStateLike,
  MAX_EDIT_BYTES,
  MAX_SYNC_BYTES,
  RICH_TEXT_QUIET_MS,
  type RowIds,
  type RowOp,
  type RowRef,
  type ServerMessage,
  applyRowOp,
  createEditState,
  diffRows,
  fieldUpdateAllowed,
  isRichText,
  isUnder,
  loadingRowIds,
  sameValue,
  snapshotForm,
  syncReplyDelay,
  toLocalPath,
  toWirePath
} from '@codeware/app-cms/util/collab';

import type { EditBadges } from './edit-badges';

/** Changes per edit message the server accepts. */
const MAX_CHANGES = 100;

/** A failed send is tried again this many times. */
const MAX_RETRIES = 3;

/** A row move is applied under the key `<arrayPath>#<rowId>`. */
const MOVE_KEY = /[^.]#[\w-]+$/;

/** The joiner takes a sync reply only this long after its request. */
const SYNC_WINDOW_MS = 10_000;

/** A submit counts for a saved notice arriving within this long. */
const SAVE_WINDOW_MS = 15_000;

/** A peer waits this long for the saver's state after a saved notice. */
const SAVED_STATE_WAIT_MS = 3000;

/** Saved states kept for a saved notice that has not arrived yet. */
const MAX_EARLY_SAVED_STATES = 10;

/** Limits of a sync reply the server accepts besides its size. */
const MAX_SYNC_FIELDS = 5000;
const MAX_SYNC_ROWS = 1000;

/** Nested arrays a row add names, at most. */
const MAX_NESTED_ARRAYS = 200;

/** Room the envelope of an edit message needs beside its changes, in bytes. */
const EDIT_ENVELOPE_BYTES = 256;

/** The size a text has on the wire, in UTF-8 bytes. */
const byteLength = (text: string): number =>
  new TextEncoder().encode(text).length;

/** The arrays inside a new row, by path relative to the row. */
type NestedRows = { path: string; ids: RowRef[] }[];

type Applied = Record<string, number>;
type SyncRequest = Extract<ServerMessage, { type: 'sync-request' }>;
type SyncReply = Extract<ServerMessage, { type: 'sync-reply' }>;
type SavedNotice = Extract<ServerMessage, { type: 'saved' }>;
type SavedState = Extract<ServerMessage, { type: 'saved-state' }>;

export type SavedNoticeKind = 'savedBy' | 'savedBefore';

const newRequestId = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replaceAll('-', '')
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

export type EditSyncDeps = {
  tab: string;
  /** `null` when the project is not localized. */
  locale: string | null;
  post: (message: EditMessage) => Promise<Response | null>;
  form: {
    /** Sets a field value, and its initial value when given. */
    update: (args: {
      path: string;
      value: unknown;
      initialValue?: unknown;
    }) => void;
    addRow: (args: {
      path: string;
      rowIndex: number;
      rowId: string;
      blockType: string | null;
    }) => void;
    moveRow: (args: {
      path: string;
      moveFromIndex: number;
      moveToIndex: number;
    }) => void;
    removeRow: (args: { path: string; rowIndex: number }) => void;
    setModified: (modified: boolean) => void;
  };
  /** True while the keyboard focus is inside the field at the local path. */
  hasFocus: (localPath: string) => boolean;
  /** The viewer's peer id, once the stream has opened. */
  selfId: () => string | null;
  /** The ids of the tabs in the presence room, the own one included. */
  roomTabs: () => string[];
  /** True while the form has unsaved changes. */
  isModified: () => boolean;
  /** True while the form is still loading its state. */
  isInitializing: () => boolean;
  /** The field permissions of the document; `undefined` until known. */
  permissions: () => FieldsPermissions | undefined;
  /** Records who edited which field, for the overlay. */
  badges: EditBadges;
  /** Tells the viewer that someone saved the document. */
  notify: (kind: SavedNoticeKind, name: string) => void;
};

type Timer = ReturnType<typeof setTimeout>;

/**
 * Sends this tab's form changes and applies the other tabs' ones, without
 * React: the form state goes in through `update`, the relayed messages
 * through `receive`, and the form is changed through `deps.form`.
 */
export const createEditSync = (deps: EditSyncDeps) => {
  const state = createEditState();
  /** The rows each array has by the shared view, by wire path. */
  const rowsBase = new Map<string, RowRef[]>();
  /** Local versions a remote apply replaced, ignored until the form catches up. */
  const stale = new Map<string, unknown[]>();
  /** Debounce timer and the value it was set for, per wire path. */
  const timers = new Map<string, { timer: Timer; value: unknown }>();
  const due = new Set<string>();
  /** A remote rich text value kept aside while the user is in the field. */
  const heldRich = new Map<string, { value: unknown; base: unknown }>();
  /**
   * A remote row's values and nested rows, applied once the form has loaded
   * the row. The paths inside are relative to the row.
   */
  const pendingRows = new Map<
    string,
    {
      path: string;
      rowId: string;
      values: Record<string, unknown>;
      nested: NestedRows;
    }
  >();
  const sentAt = new Map<string, number>();
  /** How many ops were issued per row, as `<arrayPath>#<rowId>`. */
  const rowOps = new Map<string, number>();
  /** Edit jobs waiting in the send queue for their first send, per path. */
  const unsent = new Map<string, number>();
  const retryTimers = new Set<Timer>();
  let flushTimer: Timer | null = null;
  let latest: ReturnType<typeof snapshotForm> = { values: {}, rows: {} };
  let loading = new Set<string>();
  let disposed = false;
  const createdAt = Date.now();

  let seeded = false;
  let streamOpen = false;
  let requested = false;
  let syncRequests = 0;
  /** The own sync request, until it has been answered. */
  let request: { id: string; at: number; answered: boolean } | null = null;
  /** Replies to other tabs' sync requests, by request id. */
  const replies = new Map<string, Timer>();
  /** The highest edit seq received from each other tab. */
  const received: Applied = {};
  /** Remote changes kept aside, by key, with the tab and seq they came in. */
  const deferred = new Map<string, { tab: string; seq: number }>();
  /** The applied vector at the start of the own manual save. */
  let saving: { applied: Applied; at: number } | null = null;
  /** Saved notices waiting for the saver's state, by version. */
  const waiting = new Map<
    string,
    { timer: Timer; name: string; from: string }
  >();
  /** Saver states that arrived before their saved notice, by version and sender. */
  const earlyStates = new Map<string, Applied>();
  const earlyKey = (version: string, from: string) => `${version}\n${from}`;

  /** True while an own change of the key waits for its debounce or flush. */
  const isQueued = (key: string) =>
    timers.has(key) || due.has(key) || unsent.has(key);

  /**
   * What this tab has applied of each other tab: the highest seq received,
   * below the lowest change still kept aside.
   */
  const appliedVector = (): Applied => {
    const vector = { ...received };
    for (const [key, { tab, seq }] of [...deferred]) {
      // Applied, or dropped for good: it no longer holds the seq back
      if (!state.isHeld(key) && !heldRich.has(key)) {
        deferred.delete(key);
        continue;
      }
      vector[tab] = Math.min(vector[tab] ?? 0, seq - 1);
    }
    return vector;
  };

  /** Row ids by local array path, from the shared view of the rows. */
  const rowIds: RowIds = (localPath) => {
    const wire = toWirePath(localPath, rowIds);
    return wire === null ? undefined : rowsBase.get(wire)?.map((row) => row.id);
  };

  const toLocal = (wire: string) => toLocalPath(wire, rowIds);

  /** True when the server would take a change of the wire path. */
  const canSend = (wire: string): boolean => {
    const permissions = deps.permissions();
    return permissions !== undefined && fieldUpdateAllowed(permissions, wire);
  };

  /** True while the form still loads and shows values not edited by anyone. */
  const isSettling = (): boolean =>
    deps.isInitializing() || Date.now() - createdAt < EDIT_SETTLE_MS;

  const staleKey = (kind: 'v' | 'r', path: string) => `${kind}:${path}`;

  const markStale = (key: string, version: unknown) => {
    stale.set(key, [...(stale.get(key) ?? []), version]);
  };

  /** True while the form still shows a version a remote apply replaced. */
  const isStale = (key: string, current: unknown): boolean =>
    (stale.get(key) ?? []).some((version) => sameValue(version, current));

  const clearTimer = (path: string) => {
    const entry = timers.get(path);
    if (entry) clearTimeout(entry.timer);
    timers.delete(path);
    due.delete(path);
  };

  const clearUnder = (prefix: string) => {
    for (const path of [...timers.keys()]) {
      if (isUnder(path, prefix)) clearTimer(path);
    }
    for (const path of [...rowsBase.keys()]) {
      if (isUnder(path, prefix)) rowsBase.delete(path);
    }
    for (const path of [...heldRich.keys()]) {
      if (isUnder(path, prefix)) heldRich.delete(path);
    }
  };

  /** The messages to send, one at a time and in order. */
  type Job = {
    build: (seq: number) => EditMessage | null;
    onSeq: (seq: number) => void;
    onGiveUp: (retryable: boolean, status: number | null) => void;
    onDone?: () => void;
    tries: number;
  };
  const queue: Job[] = [];
  let sending = false;

  const pump = () => {
    if (sending || disposed) return;
    const job = queue[0];
    if (!job) return;
    const seq = state.nextSeq();
    const message = job.build(seq);
    if (!message) {
      queue.shift();
      pump();
      return;
    }
    sending = true;
    job.onSeq(seq);
    void deps.post(message).then((response) => {
      if (disposed) return;
      if (response?.ok) {
        queue.shift();
        sending = false;
        job.onDone?.();
        pump();
        return;
      }
      const retryable =
        response === null || response.status >= 500 || response.status === 429;
      if (retryable && job.tries < MAX_RETRIES) {
        // The job keeps the head of the queue, so the order holds
        job.tries += 1;
        const timer = setTimeout(
          () => {
            retryTimers.delete(timer);
            sending = false;
            pump();
          },
          EDIT_RETRY_MS * (1 + Math.random())
        );
        retryTimers.add(timer);
        return;
      }
      queue.shift();
      sending = false;
      job.onGiveUp(retryable, response?.status ?? null);
      pump();
    });
  };

  /**
   * Sends a message after the ones before it, and again with a new seq when it
   * can succeed later, after a jittered wait so a burst that was throttled
   * doesn't retry in lockstep. `onGiveUp` is told whether the send could still
   * have succeeded later, and the status of the last response.
   */
  const deliver = (
    build: Job['build'],
    onSeq: Job['onSeq'],
    onGiveUp: Job['onGiveUp'],
    { onDone, head = false }: { onDone?: () => void; head?: boolean } = {}
  ) => {
    if (disposed) return;
    const job: Job = { build, onSeq, onGiveUp, onDone, tries: 0 };
    if (head) queue.unshift(job);
    else queue.push(job);
    pump();
  };

  /** A message that needs no seq and no bookkeeping once sent. */
  const post = (message: EditMessage) =>
    deliver(
      () => message,
      () => undefined,
      () => undefined
    );

  const finish = () => deps.form.setModified(true);

  /**
   * Applies the remote value kept aside for a path whose own change is not sent
   * after all, such as an edit typed back to what it was.
   */
  const applyHeld = (path: string) => {
    if (state.isPending(path)) return;
    const held = state.giveUp(path);
    if (held) applyValue(held.path, held.value);
  };

  /** Sets a remote value on the form; the baseline is already set. */
  const dispatchValue = (local: string, wire: string, value: unknown) => {
    markStale(staleKey('v', wire), latest.values[wire]);
    clearTimer(wire);
    heldRich.delete(wire);
    latest.values[wire] = value;
    deps.form.update({
      path: local,
      value,
      // Payload remounts the editor when the initial value changes
      ...(isRichText(value) ? { initialValue: value } : {})
    });
  };

  const applyValue = (wire: string, value: unknown) => {
    const local = toLocal(wire);
    if (local === null) return;
    if (isRichText(value) && deps.hasFocus(local)) {
      // The baseline goes back to what the form has, so keeping the remote
      // value aside is not read as an own edit
      const held = heldRich.get(wire);
      const base = held ? held.base : latest.values[wire];
      heldRich.set(wire, { value, base });
      state.seed({ [wire]: base });
      return;
    }
    dispatchValue(local, wire, value);
    finish();
  };

  const moveRemote = (key: string, after: unknown) => {
    const at = key.lastIndexOf('#');
    const path = key.slice(0, at);
    const rowId = key.slice(at + 1);
    const rows = rowsBase.get(path);
    const from = rows?.findIndex((row) => row.id === rowId) ?? -1;
    const local = toLocal(path);
    if (!rows || from === -1 || local === null) return;
    const next = applyRowOp(rows, {
      kind: 'move',
      path,
      rowId,
      after: typeof after === 'string' ? after : null
    });
    const to = next.findIndex((row) => row.id === rowId);
    if (to === from) return;
    markStale(staleKey('r', path), latest.rows[path]);
    rowsBase.set(path, next);
    latest.rows[path] = next;
    deps.form.moveRow({ path: local, moveFromIndex: from, moveToIndex: to });
    finish();
  };

  const addRemote = (
    path: string,
    rowId: string,
    after: string | null,
    blockType: string | null,
    values: Record<string, unknown>,
    nested: NestedRows
  ) => {
    const rows = rowsBase.get(path);
    const local = toLocal(path);
    if (!rows || local === null || rows.some((row) => row.id === rowId)) return;
    const next = applyRowOp(rows, {
      kind: 'add',
      path,
      rowId,
      after,
      blockType
    });
    markStale(staleKey('r', path), latest.rows[path]);
    rowsBase.set(path, next);
    latest.rows[path] = next;
    pendingRows.set(`${path}#${rowId}`, { path, rowId, values, nested });
    deps.form.addRow({
      path: local,
      rowIndex: next.findIndex((row) => row.id === rowId),
      rowId,
      blockType
    });
    finish();
  };

  const removeRemote = (path: string, rowId: string) => {
    const rows = rowsBase.get(path);
    const index = rows?.findIndex((row) => row.id === rowId) ?? -1;
    const local = toLocal(path);
    if (!rows || index === -1 || local === null) return;
    markStale(staleKey('r', path), latest.rows[path]);
    clearUnder(`${path}.#${rowId}`);
    pendingRows.delete(`${path}#${rowId}`);
    const next = rows.filter((row) => row.id !== rowId);
    rowsBase.set(path, next);
    latest.rows[path] = next;
    deps.form.removeRow({ path: local, rowIndex: index });
    finish();
  };

  const applyAll = (applies: { path: string; value: unknown }[]) => {
    for (const { path, value } of applies) {
      if (MOVE_KEY.test(path)) moveRemote(path, value);
      else applyValue(path, value);
    }
  };

  /**
   * Splits changes into batches within the change count and byte limits of a
   * message. A change that is too big alone is given up quietly: the baseline
   * takes it, so it is not tried again.
   */
  const batchChanges = (changes: EditChange[]): EditChange[][] => {
    const batches: EditChange[][] = [];
    let batch: EditChange[] = [];
    let bytes = EDIT_ENVELOPE_BYTES;
    for (const change of changes) {
      // One byte more for the comma between changes
      const size = byteLength(JSON.stringify(change)) + 1;
      if (EDIT_ENVELOPE_BYTES + size > MAX_EDIT_BYTES) {
        state.seed({ [change.path]: change.value });
        continue;
      }
      if (batch.length >= MAX_CHANGES || bytes + size > MAX_EDIT_BYTES) {
        batches.push(batch);
        batch = [];
        bytes = EDIT_ENVELOPE_BYTES;
      }
      batch.push(change);
      bytes += size;
    }
    if (batch.length > 0) batches.push(batch);
    return batches;
  };

  /** Sends the due changes, a batch at a time. */
  const flush = () => {
    flushTimer = null;
    const paths = [...due].filter((path) => path in latest.values);
    due.clear();
    const differing = new Set(
      state.changed(
        Object.fromEntries(paths.map((path) => [path, latest.values[path]]))
      )
    );
    for (const path of paths) {
      if (!differing.has(path)) applyHeld(path);
    }
    const changes: EditChange[] = paths
      .filter((path) => differing.has(path))
      .map((path) => ({ path, value: latest.values[path] }));
    for (const batch of batchChanges(changes)) {
      sendEdit(batch);
    }
  };

  const sendEdit = (batch: EditChange[]) => {
    let last = 0;
    let live = batch;
    // Until its first send, the paths count as queued: a remote value is held
    for (const { path } of batch) {
      unsent.set(path, (unsent.get(path) ?? 0) + 1);
    }
    deliver(
      (seq) => {
        // A newer send of a path replaces this one, so a retry leaves it out
        live =
          last === 0
            ? batch
            : batch.filter(({ path }) => sentAt.get(path) === last);
        return live.length === 0
          ? null
          : {
              type: 'edit',
              tab: deps.tab,
              seq,
              locale: deps.locale,
              changes: live
            };
      },
      (seq) => {
        if (last === 0) {
          for (const { path } of batch) {
            const count = (unsent.get(path) ?? 1) - 1;
            if (count > 0) unsent.set(path, count);
            else unsent.delete(path);
          }
        }
        last = seq;
        state.sent(live, seq);
        for (const { path } of live) sentAt.set(path, seq);
      },
      () => {
        for (const { path } of live) {
          if (sentAt.get(path) !== last) continue;
          const applied = state.giveUp(path);
          if (applied) applyValue(applied.path, applied.value);
        }
      }
    );
  };

  const scheduleFlush = () => {
    flushTimer ??= setTimeout(flush, 0);
  };

  const schedule = (path: string, value: unknown) => {
    const entry = timers.get(path);
    // Unrelated form updates don't push the send back
    if (entry && entry.value === value) return;
    clearTimer(path);
    const delay = isRichText(value) ? RICH_TEXT_QUIET_MS : EDIT_DEBOUNCE_MS;
    timers.set(path, {
      value,
      timer: setTimeout(() => {
        timers.delete(path);
        due.add(path);
        scheduleFlush();
      }, delay)
    });
  };

  /**
   * What the form shows while it is created or loads, a locale change's new
   * values among them, is nobody's edit: it becomes the baseline unsent.
   */
  const takeAsBaseline = (keepFocused: boolean) => {
    const adding = new Set([...pendingRows.values()].map((row) => row.path));
    for (const [path, rows] of Object.entries(latest.rows)) {
      if (!adding.has(path)) rowsBase.set(path, rows);
    }
    // A field the user is typing in is an edit, even this early
    const typing = (wire: string) => {
      if (!keepFocused) return false;
      const local = toLocal(wire);
      return local !== null && deps.hasFocus(local);
    };
    state.seed(
      Object.fromEntries(
        Object.entries(latest.values).filter(([wire]) => !typing(wire))
      )
    );
    for (const path of [...timers.keys()]) {
      if (!typing(path)) clearTimer(path);
    }
    stale.clear();
    applyPendingRows();
  };

  /** True when every row on the path is known to the others. */
  const isShared = (wire: string) => toLocal(wire) !== null;

  const syncValues = (touched: Set<string>) => {
    const differing = new Set<string>();
    for (const path of state.changed(latest.values)) {
      const value = latest.values[path];
      if (!canSend(path)) {
        // The server would refuse the whole message over it
        state.seed({ [path]: value });
        continue;
      }
      if (!isShared(path)) {
        // Inside a row not announced yet; its row-add carries the value
        state.seed({ [path]: value });
        continue;
      }
      const key = staleKey('v', path);
      touched.add(key);
      if (isStale(key, value)) continue;
      differing.add(path);
      schedule(path, value);
    }
    for (const path of [...timers.keys()]) {
      if (differing.has(path)) continue;
      clearTimer(path);
      applyHeld(path);
    }
  };

  const syncRows = (touched: Set<string>) => {
    for (const [path, rows] of Object.entries(latest.rows)) {
      // A path seen for the first time seeds the baseline silently
      if (!rowsBase.has(path)) rowsBase.set(path, rows);
    }
    const ops = diffRows(Object.fromEntries(rowsBase), latest.rows);
    const byPath = new Map<string, RowOp[]>();
    for (const op of ops)
      byPath.set(op.path, [...(byPath.get(op.path) ?? []), op]);

    for (const [path, pathOps] of byPath) {
      const key = staleKey('r', path);
      touched.add(key);
      if (isStale(key, latest.rows[path])) continue;
      for (const op of pathOps) {
        if (op.kind === 'add' && loading.has(op.rowId)) break;
        const before = rowsBase.get(path) ?? [];
        sendRowOp(op, before);
        rowsBase.set(path, applyRowOp(before, op));
      }
    }
  };

  /**
   * Takes a row add back out of the shared view of the rows, so the next form
   * update diffs it again and announces it anew.
   */
  const revertAdd = (path: string, rowId: string) => {
    const rows = rowsBase.get(path);
    if (rows) {
      rowsBase.set(
        path,
        rows.filter((row) => row.id !== rowId)
      );
    }
  };

  /** Puts a removed row back into the shared view, where it was. */
  const revertRemove = (path: string, row: RowRef, after: string | null) => {
    const rows = rowsBase.get(path);
    if (!rows || rows.some((r) => r.id === row.id)) return;
    rowsBase.set(
      path,
      applyRowOp(rows, {
        kind: 'add',
        path,
        rowId: row.id,
        after,
        blockType: row.blockType
      })
    );
  };

  /**
   * Sends a row op. The retry of a `supersedable` one (a move) is dropped when
   * a newer op for the same row has been issued since; a dropped add or remove
   * would leave the row unknown to the others.
   */
  const deliverRow = (
    path: string,
    rowId: string,
    build: Job['build'],
    onSeq: Job['onSeq'],
    onGiveUp: Job['onGiveUp'],
    {
      supersedable = false,
      ...options
    }: Parameters<typeof deliver>[3] & { supersedable?: boolean } = {}
  ) => {
    const key = `${path}#${rowId}`;
    const token = (rowOps.get(key) ?? 0) + 1;
    rowOps.set(key, token);
    let sent = false;
    deliver(
      (seq) =>
        supersedable && sent && rowOps.get(key) !== token ? null : build(seq),
      (seq) => {
        sent = true;
        onSeq(seq);
      },
      onGiveUp,
      options
    );
  };

  /** `before` is the shared view of the array's rows ahead of the op. */
  const sendRowOp = (op: RowOp, before: readonly RowRef[]) => {
    const { path, rowId } = op;
    switch (op.kind) {
      case 'add': {
        if (!canSend(path)) return;
        const prefix = `${path}.#${rowId}.`;
        const values = Object.fromEntries(
          Object.entries(latest.values)
            .filter(([wire]) => wire.startsWith(prefix))
            .map(([wire, value]) => [wire.slice(prefix.length), value])
        );
        state.seed(
          Object.fromEntries(
            Object.entries(values).map(([rel, value]) => [prefix + rel, value])
          )
        );
        const sendable = Object.fromEntries(
          Object.entries(values).filter(([rel]) => canSend(prefix + rel))
        );
        const rows: NestedRows = Object.entries(latest.rows)
          .filter(([wire]) => wire.startsWith(prefix))
          .map(([wire, ids]) => ({ path: wire.slice(prefix.length), ids }))
          .filter(
            ({ path: rel, ids }) => ids.length > 0 && canSend(prefix + rel)
          )
          .slice(0, MAX_NESTED_ARRAYS);
        const sendAdd = (bare: boolean) =>
          deliverRow(
            path,
            rowId,
            (seq) => ({
              type: 'row-add',
              tab: deps.tab,
              seq,
              locale: deps.locale,
              path,
              rowId,
              after: op.after,
              blockType: op.blockType,
              values: bare ? {} : sendable,
              rows: bare ? [] : rows
            }),
            (seq) => state.sentRow(seq),
            (retryable, status) => {
              if (retryable) revertAdd(path, rowId);
              // Over the size cap: the row alone, then its values as edits
              else if (
                !bare &&
                status === 413 &&
                (rows.length > 0 || Object.keys(sendable).length > 0)
              ) {
                for (const { path: rel } of rows) {
                  // The next diff announces the rows of the arrays directly in
                  // the row; the ones further down come with those rows
                  if (!rel.includes('#')) rowsBase.set(prefix + rel, []);
                }
                sendAdd(true);
              }
            },
            {
              head: bare,
              onDone: bare
                ? () => {
                    const own = Object.entries(sendable)
                      .filter(
                        ([rel]) =>
                          !rows.some(({ path: nested }) =>
                            rel.startsWith(`${nested}.#`)
                          )
                      )
                      .map(([rel, value]) => ({ path: prefix + rel, value }));
                    for (const batch of batchChanges(own)) sendEdit(batch);
                  }
                : undefined
            }
          );
        sendAdd(false);
        return;
      }
      case 'move':
        deliverRow(
          path,
          rowId,
          (seq) => ({
            type: 'row-move',
            tab: deps.tab,
            seq,
            locale: deps.locale,
            path,
            rowId,
            after: op.after
          }),
          (seq) => state.sentMove(path, rowId, seq),
          () => {
            const applied = state.giveUp(`${path}#${rowId}`);
            if (applied) applyAll([applied]);
          },
          { supersedable: true }
        );
        return;
      case 'remove': {
        clearUnder(`${path}.#${rowId}`);
        state.removeRow(path, rowId);
        if (!canSend(path)) return;
        const index = before.findIndex((row) => row.id === rowId);
        const removed = index === -1 ? null : before[index];
        const after = index > 0 ? before[index - 1].id : null;
        deliverRow(
          path,
          rowId,
          (seq) => ({
            type: 'row-remove',
            tab: deps.tab,
            seq,
            locale: deps.locale,
            path,
            rowId
          }),
          (seq) => state.sentRow(seq),
          (retryable) => {
            if (retryable && removed) revertRemove(path, removed, after);
          }
        );
        return;
      }
    }
  };

  /**
   * Adds the rows of the arrays inside a loaded remote row, in the sender's
   * order and with its ids; each of them waits for its own load before it has
   * its values and arrays set.
   */
  const addNestedRows = (row: {
    path: string;
    rowId: string;
    values: Record<string, unknown>;
    nested: NestedRows;
  }) => {
    const prefix = `${row.path}.#${row.rowId}.`;
    // Arrays inside the rows of an array are for those rows to add
    const direct = row.nested.filter(({ path }) => !path.includes('#'));
    for (const { path: rel, ids } of direct) {
      const array = prefix + rel;
      if (!rowsBase.has(array)) continue;
      let after: string | null = null;
      for (const ref of ids) {
        const own = `${rel}.#${ref.id}.`;
        addRemote(
          array,
          ref.id,
          after,
          ref.blockType,
          Object.fromEntries(
            Object.entries(row.values)
              .filter(([path]) => path.startsWith(own))
              .map(([path, value]) => [path.slice(own.length), value])
          ),
          row.nested
            .filter(({ path }) => path.startsWith(own))
            .map(({ path, ids: nestedIds }) => ({
              path: path.slice(own.length),
              ids: nestedIds
            }))
        );
        after = ref.id;
      }
    }
  };

  /** Adds the nested rows of remote rows and applies their values once loaded. */
  const applyPendingRows = () => {
    // Rows added meanwhile wait for the form to show them
    for (const [key, row] of [...pendingRows]) {
      const present = latest.rows[row.path]?.some((r) => r.id === row.rowId);
      if (!present || loading.has(row.rowId)) continue;
      pendingRows.delete(key);
      addNestedRows(row);
      const prefix = `${row.path}.#${row.rowId}.`;
      for (const [rel, value] of Object.entries(row.values)) {
        // The values inside a nested row come with that row
        if (row.nested.some(({ path }) => rel.startsWith(`${path}.#`)))
          continue;
        const wire = prefix + rel;
        const local = toLocal(wire);
        if (local === null) continue;
        state.seed({ [wire]: value });
        dispatchValue(local, wire, value);
      }
      finish();
    }
  };

  const releaseHeld = (wire: string) => {
    const held = heldRich.get(wire);
    if (!held) return;
    heldRich.delete(wire);
    // What the user typed meanwhile is sent and wins over the remote value
    if (!sameValue(latest.values[wire], held.base)) return;
    const local = toLocal(wire);
    if (local === null) return;
    state.seed({ [wire]: held.value });
    dispatchValue(local, wire, held.value);
    finish();
  };

  /** Asks the room for its unsaved state, once the stream and form are ready. */
  const maybeRequestSync = () => {
    if (requested || !seeded || !streamOpen) return;
    requested = true;
    // A retry asks with a new request id
    let tries = 0;
    const mine = ++syncRequests;
    deliver(
      () => {
        // A newer request, from a reconnect, takes over
        if (mine !== syncRequests) return null;
        if (tries > 0 && request?.answered) return null;
        tries += 1;
        const id = newRequestId();
        request = { id, at: Date.now(), answered: false };
        return {
          type: 'sync-request',
          tab: deps.tab,
          locale: deps.locale,
          request: id
        };
      },
      () => undefined,
      () => undefined
    );
  };

  const sendSyncReply = (to: SyncRequest) => {
    if (!deps.isModified() || deps.permissions() === undefined) return;
    // What the server would refuse makes it refuse the whole reply
    const fields = Object.entries(latest.values)
      .filter(([path]) => canSend(path))
      .map(([path, value]) => ({ path, value }));
    const rows = Object.entries(latest.rows)
      .filter(([path]) => canSend(path))
      .map(([path, ids]) => ({ path, ids }));
    if (fields.length > MAX_SYNC_FIELDS || rows.length > MAX_SYNC_ROWS) return;
    const message: EditMessage = {
      type: 'sync-reply',
      tab: deps.tab,
      locale: deps.locale,
      request: to.request,
      to: to.tab,
      fields,
      rows,
      modified: true
    };
    if (byteLength(JSON.stringify(message)) > MAX_SYNC_BYTES) return;
    post(message);
  };

  const onSyncRequest = (message: SyncRequest) => {
    if (message.tab === deps.tab || message.locale !== deps.locale) return;
    if (!deps.isModified() || replies.has(message.request)) return;
    const delay = syncReplyDelay(deps.tab, deps.roomTabs(), message.tab);
    const timer = setTimeout(() => {
      replies.delete(message.request);
      sendSyncReply(message);
    }, delay);
    replies.set(message.request, timer);
  };

  /** Brings the form to the replier's state without echoing any of it. */
  const applySyncReply = (reply: SyncReply) => {
    const addedRows: string[] = [];
    // Parents first, so an array inside a row the reply adds is not looked up
    // before that row is known
    const depth = (path: string) => path.split('.').length;
    const ordered = [...reply.rows].sort(
      (a, b) => depth(a.path) - depth(b.path)
    );
    for (const { path, ids } of ordered) {
      const before = rowsBase.get(path);
      if (!before) continue;
      for (const op of diffRows({ [path]: before }, { [path]: ids })) {
        switch (op.kind) {
          case 'remove':
            removeRemote(op.path, op.rowId);
            break;
          case 'move':
            moveRemote(`${op.path}#${op.rowId}`, op.after);
            break;
          case 'add': {
            const prefix = `${op.path}.#${op.rowId}.`;
            addedRows.push(prefix);
            const values = Object.fromEntries(
              reply.fields
                .filter(({ path: field }) => field.startsWith(prefix))
                .map(({ path: field, value }) => [
                  field.slice(prefix.length),
                  value
                ])
            );
            // The arrays inside the row come with it; its load comes first
            const nested = reply.rows
              .filter(({ path: array }) => array.startsWith(prefix))
              .map(({ path: array, ids: refs }) => ({
                path: array.slice(prefix.length),
                ids: refs
              }));
            addRemote(
              op.path,
              op.rowId,
              op.after,
              op.blockType,
              values,
              nested
            );
          }
        }
      }
    }
    for (const { path, value } of reply.fields) {
      if (addedRows.some((prefix) => path.startsWith(prefix))) continue;
      if (!(path in latest.values) || toLocal(path) === null) continue;
      if (sameValue(latest.values[path], value)) continue;
      if (state.isPending(path) || timers.has(path) || due.has(path)) continue;
      state.seed({ [path]: value });
      applyValue(path, value);
    }
  };

  const onSyncReply = (message: SyncReply) => {
    // Another tab's answer settles the request for everybody
    const timer = replies.get(message.request);
    if (timer) {
      clearTimeout(timer);
      replies.delete(message.request);
    }
    if (
      message.locale !== deps.locale ||
      message.to !== deps.tab ||
      !request ||
      request.answered ||
      request.id !== message.request ||
      Date.now() - request.at > SYNC_WINDOW_MS
    ) {
      return;
    }
    request.answered = true;
    applySyncReply(message);
  };

  /** True while a change is waiting to be sent. */
  const hasUnsent = () =>
    timers.size > 0 || due.size > 0 || flushTimer !== null;

  /** Tells the viewer who saved, and clears the form if that covers it all. */
  const settleSaved = (name: string, savedApplied: Applied | null) => {
    if (!savedApplied) {
      // Nothing says what the save contained, so the form stays as it is
      deps.notify(deps.isModified() ? 'savedBefore' : 'savedBy', name);
      return;
    }
    if (state.isClean(savedApplied[deps.tab] ?? 0) && !hasUnsent()) {
      deps.form.setModified(false);
      deps.notify('savedBy', name);
    } else {
      deps.notify('savedBefore', name);
    }
  };

  const onSaved = (message: SavedNotice) => {
    if (saving && Date.now() - saving.at > SAVE_WINDOW_MS) saving = null;
    if (saving && message.from.id === deps.selfId()) {
      const capture = saving;
      saving = null;
      post({
        type: 'saved-state',
        tab: deps.tab,
        versionId: message.versionId,
        applied: capture.applied
      });
      return;
    }
    const key = String(message.versionId);
    // Only the saver's own state counts; the server sets `from` of both
    const early = earlyStates.get(earlyKey(key, message.from.id));
    if (early) {
      earlyStates.delete(earlyKey(key, message.from.id));
      settleSaved(message.from.name, early);
      return;
    }
    if (waiting.has(key)) return;
    const timer = setTimeout(() => {
      waiting.delete(key);
      settleSaved(message.from.name, null);
    }, SAVED_STATE_WAIT_MS);
    waiting.set(key, {
      timer,
      name: message.from.name,
      from: message.from.id
    });
  };

  const onSavedState = (message: SavedState) => {
    if (message.tab === deps.tab) return;
    const key = String(message.versionId);
    const entry = waiting.get(key);
    if (entry) {
      // A state from anyone but the saver is ignored; the wait goes on
      if (entry.from !== message.from.id) return;
      clearTimeout(entry.timer);
      waiting.delete(key);
      settleSaved(entry.name, message.applied);
      return;
    }
    earlyStates.set(earlyKey(key, message.from.id), message.applied);
    if (earlyStates.size > MAX_EARLY_SAVED_STATES) {
      const oldest = earlyStates.keys().next();
      if (!oldest.done) earlyStates.delete(oldest.value);
    }
  };

  /** Notes who edited which field, for the badge on their focus ring. */
  const recordBadge = (
    message: Extract<
      ServerMessage,
      { type: 'edit' | 'row-add' | 'row-move' | 'row-remove' }
    >
  ) => {
    const wires =
      message.type === 'edit'
        ? message.changes.map(({ path }) => path)
        : [message.path];
    const now = Date.now();
    for (const wire of wires) {
      const local = toLocal(wire);
      if (local !== null) deps.badges.record(message.from.id, local, now);
    }
  };

  return {
    /** The form state changed. */
    update(formState: FormStateLike) {
      if (disposed) return;
      latest = snapshotForm(formState);
      loading = loadingRowIds(formState);
      if (isSettling()) {
        const initializing = deps.isInitializing();
        takeAsBaseline(!initializing);
        // What the user types in the window is sent like any edit
        if (!initializing) syncValues(new Set());
      } else {
        const touched = new Set<string>();
        syncRows(touched);
        applyPendingRows();
        syncValues(touched);
        for (const key of [...stale.keys()]) {
          if (!touched.has(key)) stale.delete(key);
        }
      }
      if (Object.keys(formState).length > 0) seeded = true;
      maybeRequestSync();
    },

    /** The event stream is open; a late joiner asks for the room's state. */
    streamReady() {
      if (disposed) return;
      streamOpen = true;
      // A reconnect asks the room again, with a new request id
      requested = false;
      maybeRequestSync();
    },

    /** A manual save started: what this tab has applied is what it saves. */
    submitStarted() {
      if (disposed) return;
      saving = { applied: appliedVector(), at: Date.now() };
    },

    /** A relayed message arrived. */
    receive(message: ServerMessage) {
      if (disposed) return;
      switch (message.type) {
        case 'sync-request':
          onSyncRequest(message);
          return;
        case 'sync-reply':
          onSyncReply(message);
          return;
        case 'saved':
          onSaved(message);
          return;
        case 'saved-state':
          onSavedState(message);
          return;
        case 'edit':
        case 'row-move':
        case 'row-remove':
        case 'row-add':
          break;
        default:
          return;
      }
      if (message.locale !== deps.locale) return;
      const own = message.tab === deps.tab;
      // Another viewer with our tab id is not our echo, and not a remote tab
      if (own && message.from.id !== deps.selfId()) return;
      if (!own) {
        received[message.tab] = Math.max(
          received[message.tab] ?? 0,
          message.seq
        );
        recordBadge(message);
      }
      switch (message.type) {
        case 'edit':
        case 'row-move': {
          applyAll(state.receive(message, deps.tab, isQueued));
          if (own) return;
          // A change kept aside is not applied yet, so the tab's seq is not
          const keys =
            message.type === 'edit'
              ? message.changes.map(({ path }) => path)
              : [`${message.path}#${message.rowId}`];
          for (const key of keys) {
            if (state.isHeld(key) || heldRich.has(key)) {
              deferred.set(key, { tab: message.tab, seq: message.seq });
            } else {
              deferred.delete(key);
            }
          }
          return;
        }
        case 'row-remove':
          state.receive(message, deps.tab);
          if (!own) removeRemote(message.path, message.rowId);
          return;
        case 'row-add':
          if (!own) {
            addRemote(
              message.path,
              message.rowId,
              message.after,
              message.blockType,
              message.values,
              message.rows
            );
          }
          return;
      }
    },

    /** Focus left the field at the local path. */
    blur(localPath: string) {
      const wire = toWirePath(localPath, rowIds);
      if (wire === null) return;
      const near = (path: string) => isUnder(path, wire) || isUnder(wire, path);
      for (const path of [...timers.keys()]) {
        if (near(path) && isRichText(latest.values[path])) {
          clearTimer(path);
          due.add(path);
          scheduleFlush();
        }
      }
      for (const path of [...heldRich.keys()]) {
        if (near(path)) releaseHeld(path);
      }
    },

    dispose() {
      disposed = true;
      for (const entry of timers.values()) clearTimeout(entry.timer);
      for (const timer of retryTimers) clearTimeout(timer);
      if (flushTimer) clearTimeout(flushTimer);
      for (const timer of replies.values()) clearTimeout(timer);
      for (const { timer } of waiting.values()) clearTimeout(timer);
      replies.clear();
      waiting.clear();
      queue.length = 0;
      timers.clear();
      retryTimers.clear();
      due.clear();
    }
  };
};

export type EditSync = ReturnType<typeof createEditSync>;
