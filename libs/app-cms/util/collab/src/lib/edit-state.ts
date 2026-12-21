import type { EditChange, ServerEditMessage } from './protocol';
import { isUnder } from './wire-path';

/** A remote value to apply; a row move uses the key `<arrayPath>#<rowId>` and `after` as value. */
export type Apply = { path: string; value: unknown };

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonical(item)])
    );
  }
  return value;
};

/** Deep equality by JSON with sorted object keys. */
export const sameValue = (a: unknown, b: unknown): boolean =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

const moveKey = (arrayPath: string, rowId: string): string =>
  `${arrayPath}#${rowId}`;

/**
 * What one tab knows about its own and remote edits, per wire path key:
 * `baseline` is the last value sent or applied, `pending` the highest own seq
 * not yet echoed, `held` the latest remote value that arrived meanwhile.
 */
export const createEditState = () => {
  const baseline = new Map<string, unknown>();
  const pending = new Map<string, number>();
  const held = new Map<string, unknown>();
  let seq = 0;
  let lastSeqSent = 0;

  const drop = (key: string) => {
    baseline.delete(key);
    pending.delete(key);
    held.delete(key);
  };

  const removeRow = (arrayPath: string, rowId: string) => {
    const prefix = `${arrayPath}.#${rowId}`;
    const keys = new Set([
      ...baseline.keys(),
      ...pending.keys(),
      ...held.keys()
    ]);
    for (const key of keys) {
      if (isUnder(key, prefix) || key === moveKey(arrayPath, rowId)) {
        drop(key);
      }
    }
  };

  /** Own echo clears pending up to `echoed` and drops the held value. */
  const echo = (key: string, echoed: number) => {
    const own = pending.get(key);
    if (own !== undefined && own <= echoed) {
      pending.delete(key);
      held.delete(key);
    }
  };

  /** A remote value is held while own is pending or queued, else applied. */
  const remote = (
    key: string,
    value: unknown,
    queued: (key: string) => boolean
  ): Apply[] => {
    if (pending.has(key) || queued(key)) {
      held.set(key, value);
      return [];
    }
    baseline.set(key, value);
    return [{ path: key, value }];
  };

  return {
    /**
     * Paths whose value differs from the baseline. A path without a baseline
     * is seeded silently and not reported.
     */
    changed(current: Record<string, unknown>): string[] {
      const paths: string[] = [];
      for (const [path, value] of Object.entries(current)) {
        if (!baseline.has(path)) {
          baseline.set(path, value);
        } else if (
          baseline.get(path) !== value &&
          !sameValue(baseline.get(path), value)
        ) {
          paths.push(path);
        }
      }
      return paths;
    },

    /** Sets baselines without reporting: initial load, sync-reply apply. */
    seed(values: Record<string, unknown>) {
      for (const [path, value] of Object.entries(values)) {
        baseline.set(path, value);
      }
    },

    nextSeq(): number {
      seq += 1;
      return seq;
    },

    sent(changes: EditChange[], sentSeq: number) {
      lastSeqSent = Math.max(lastSeqSent, sentSeq);
      for (const { path, value } of changes) {
        baseline.set(path, value);
        pending.set(path, sentSeq);
      }
    },

    sentMove(arrayPath: string, rowId: string, sentSeq: number) {
      lastSeqSent = Math.max(lastSeqSent, sentSeq);
      pending.set(moveKey(arrayPath, rowId), sentSeq);
    },

    /** A row add or remove was sent: nothing is held, only the seq counts. */
    sentRow(sentSeq: number) {
      lastSeqSent = Math.max(lastSeqSent, sentSeq);
    },

    /**
     * Returns the remote values to apply to the form. `queued` says whether an
     * own change of the key waits to be sent, which holds a remote value too.
     */
    receive(
      message: ServerEditMessage,
      ownTab: string,
      queued: (key: string) => boolean = () => false
    ): Apply[] {
      const own = message.tab === ownTab;
      switch (message.type) {
        case 'edit': {
          if (own) {
            for (const { path } of message.changes) echo(path, message.seq);
            return [];
          }
          return message.changes.flatMap(({ path, value }) =>
            remote(path, value, queued)
          );
        }
        case 'row-move': {
          const key = moveKey(message.path, message.rowId);
          if (own) {
            echo(key, message.seq);
            return [];
          }
          return remote(key, message.after, queued);
        }
        case 'row-remove':
          removeRow(message.path, message.rowId);
          return [];
        default:
          return [];
      }
    },

    /** A send failed for good: the held remote value, if any, is applied. */
    giveUp(path: string): Apply | null {
      pending.delete(path);
      if (!held.has(path)) return null;
      const value = held.get(path);
      held.delete(path);
      baseline.set(path, value);
      return { path, value };
    },

    /** True while an own send of the key is not echoed yet. */
    isPending(key: string): boolean {
      return pending.has(key);
    },

    /** True while a remote value of the key is held back. */
    isHeld(key: string): boolean {
      return held.has(key);
    },

    /** Drops every key under the row. */
    removeRow,

    /** True when nothing is pending and the saver applied our latest send. */
    isClean(appliedForMe: number): boolean {
      return pending.size === 0 && appliedForMe >= lastSeqSent;
    }
  };
};

export type EditState = ReturnType<typeof createEditState>;
