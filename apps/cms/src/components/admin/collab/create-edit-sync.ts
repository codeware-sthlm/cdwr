import {
  EDIT_DEBOUNCE_MS,
  EDIT_RETRY_MS,
  type EditChange,
  type EditMessage,
  type FormStateLike,
  MAX_SYNC_BYTES,
  RICH_TEXT_QUIET_MS,
  type RowIds,
  type RowOp,
  type RowRef,
  type ServerMessage,
  applyRowOp,
  createEditState,
  diffRows,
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
  /** Values of a remote row, applied once the form has loaded the row. */
  const pendingRows = new Map<
    string,
    { path: string; rowId: string; values: Record<string, unknown> }
  >();
  const sentAt = new Map<string, number>();
  const retryTimers = new Set<Timer>();
  let flushTimer: Timer | null = null;
  let latest: ReturnType<typeof snapshotForm> = { values: {}, rows: {} };
  let loading = new Set<string>();
  let disposed = false;

  let seeded = false;
  let streamOpen = false;
  let requested = false;
  /** The own sync request, until it has been answered. */
  let request: { id: string; at: number; answered: boolean } | null = null;
  /** Replies to other tabs' sync requests, by request id. */
  const replies = new Map<string, Timer>();
  /** The highest edit seq received from each other tab. */
  const applied: Applied = {};
  /** The applied vector at the start of the own manual save. */
  let saving: { applied: Applied; at: number } | null = null;
  /** Saved notices waiting for the saver's state, by version. */
  const waiting = new Map<string, { timer: Timer; name: string }>();
  /** Saver states that arrived before their saved notice, by version. */
  const earlyStates = new Map<string, Applied>();

  /** Row ids by local array path, from the shared view of the rows. */
  const rowIds: RowIds = (localPath) => {
    const wire = toWirePath(localPath, rowIds);
    return wire === null ? undefined : rowsBase.get(wire)?.map((row) => row.id);
  };

  const toLocal = (wire: string) => toLocalPath(wire, rowIds);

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

  /** Sends a message, and again with a new seq when it can succeed later. */
  const deliver = (
    build: (seq: number) => EditMessage | null,
    onSeq: (seq: number) => void,
    onGiveUp: () => void
  ) => {
    const attempt = (tries: number) => {
      if (disposed) return;
      const seq = state.nextSeq();
      const message = build(seq);
      if (!message) return;
      onSeq(seq);
      void deps.post(message).then((response) => {
        if (disposed || response?.ok) return;
        const retryable =
          response === null ||
          response.status >= 500 ||
          response.status === 429;
        if (retryable && tries < MAX_RETRIES) {
          const timer = setTimeout(() => {
            retryTimers.delete(timer);
            attempt(tries + 1);
          }, EDIT_RETRY_MS);
          retryTimers.add(timer);
        } else {
          onGiveUp();
        }
      });
    };
    attempt(0);
  };

  const finish = () => deps.form.setModified(true);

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
    values: Record<string, unknown>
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
    pendingRows.set(`${path}#${rowId}`, { path, rowId, values });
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
    const changes: EditChange[] = paths
      .filter((path) => differing.has(path))
      .map((path) => ({ path, value: latest.values[path] }));
    for (let i = 0; i < changes.length; i += MAX_CHANGES) {
      const batch = changes.slice(i, i + MAX_CHANGES);
      sendEdit(batch);
    }
  };

  const sendEdit = (batch: EditChange[]) => {
    let last = 0;
    let live = batch;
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

  /** True when every row on the path is known to the others. */
  const isShared = (wire: string) => toLocal(wire) !== null;

  const syncValues = (touched: Set<string>) => {
    const differing = new Set<string>();
    for (const path of state.changed(latest.values)) {
      const value = latest.values[path];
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
      if (!differing.has(path)) clearTimer(path);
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
        sendRowOp(op);
        rowsBase.set(path, applyRowOp(rowsBase.get(path) ?? [], op));
      }
    }
  };

  const sendRowOp = (op: RowOp) => {
    const { path, rowId } = op;
    switch (op.kind) {
      case 'add': {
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
        deliver(
          (seq) => ({
            type: 'row-add',
            tab: deps.tab,
            seq,
            locale: deps.locale,
            path,
            rowId,
            after: op.after,
            blockType: op.blockType,
            values
          }),
          (seq) => state.sentRow(seq),
          () => undefined
        );
        return;
      }
      case 'move':
        deliver(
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
          }
        );
        return;
      case 'remove':
        clearUnder(`${path}.#${rowId}`);
        state.removeRow(path, rowId);
        deliver(
          (seq) => ({
            type: 'row-remove',
            tab: deps.tab,
            seq,
            locale: deps.locale,
            path,
            rowId
          }),
          (seq) => state.sentRow(seq),
          () => undefined
        );
    }
  };

  /** Applies the values of remote rows once the form has loaded them. */
  const applyPendingRows = () => {
    for (const [key, row] of pendingRows) {
      const present = latest.rows[row.path]?.some((r) => r.id === row.rowId);
      if (!present || loading.has(row.rowId)) continue;
      pendingRows.delete(key);
      const prefix = `${row.path}.#${row.rowId}.`;
      for (const [rel, value] of Object.entries(row.values)) {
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
    const id = newRequestId();
    request = { id, at: Date.now(), answered: false };
    void deps.post({
      type: 'sync-request',
      tab: deps.tab,
      locale: deps.locale,
      request: id
    });
  };

  const sendSyncReply = (to: SyncRequest) => {
    if (!deps.isModified()) return;
    const fields = Object.entries(latest.values).map(([path, value]) => ({
      path,
      value
    }));
    const rows = Object.entries(latest.rows).map(([path, ids]) => ({
      path,
      ids
    }));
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
    if (JSON.stringify(message).length > MAX_SYNC_BYTES) return;
    void deps.post(message);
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
    for (const { path, ids } of reply.rows) {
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
            addRemote(op.path, op.rowId, op.after, op.blockType, values);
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
      void deps.post({
        type: 'saved-state',
        tab: deps.tab,
        versionId: message.versionId,
        applied: capture.applied
      });
      return;
    }
    const key = String(message.versionId);
    const early = earlyStates.get(key);
    if (early) {
      earlyStates.delete(key);
      settleSaved(message.from.name, early);
      return;
    }
    if (waiting.has(key)) return;
    const timer = setTimeout(() => {
      waiting.delete(key);
      settleSaved(message.from.name, null);
    }, SAVED_STATE_WAIT_MS);
    waiting.set(key, { timer, name: message.from.name });
  };

  const onSavedState = (message: SavedState) => {
    if (message.tab === deps.tab) return;
    const key = String(message.versionId);
    const entry = waiting.get(key);
    if (entry) {
      clearTimeout(entry.timer);
      waiting.delete(key);
      settleSaved(entry.name, message.applied);
      return;
    }
    earlyStates.set(key, message.applied);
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
      const touched = new Set<string>();
      syncRows(touched);
      applyPendingRows();
      syncValues(touched);
      for (const key of [...stale.keys()]) {
        if (!touched.has(key)) stale.delete(key);
      }
      if (Object.keys(formState).length > 0) seeded = true;
      maybeRequestSync();
    },

    /** The event stream is open; a late joiner asks for the room's state. */
    streamReady() {
      if (disposed) return;
      streamOpen = true;
      maybeRequestSync();
    },

    /** A manual save started: what this tab has applied is what it saves. */
    submitStarted() {
      if (disposed) return;
      saving = { applied: { ...applied }, at: Date.now() };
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
      if (!own) {
        applied[message.tab] = Math.max(applied[message.tab] ?? 0, message.seq);
        recordBadge(message);
      }
      switch (message.type) {
        case 'edit':
        case 'row-move':
          applyAll(state.receive(message, deps.tab));
          return;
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
              message.values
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
      timers.clear();
      retryTimers.clear();
      due.clear();
    }
  };
};

export type EditSync = ReturnType<typeof createEditSync>;
