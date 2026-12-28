import { isTauri } from '@tauri-apps/api/core';

import { platform } from '../platform';
import {
  type NotifyMatrix,
  type PushTarget,
  loadNotifySettings
} from '../push';
import type { NoticeRow } from '../supabase';

import { type NotifyEvent, isNotifyEvent } from './notify-events';

/** A notice's push kind; the generated row type predates the `push` column, so it is read here */
export const noticeKind = (row: NoticeRow): NotifyEvent | null => {
  const push: unknown = (row as { push?: unknown }).push;
  return isNotifyEvent(push) ? push : null;
};

/**
 * The notices to show on the Mac, oldest first, and the ids seen after them. `seen` null is the
 * first payload since start: it only seeds, so opening the desk replays nothing. Without a matrix
 * (no control token) nothing shows, but the rows still count as seen, so a later load doesn't
 * replay them either; the notifier holds rows itself while a target's switches load.
 */
export const macNotices = (
  seen: ReadonlySet<string> | null,
  rows: readonly NoticeRow[],
  matrix: NotifyMatrix | null
): { show: NoticeRow[]; seen: Set<string> } => {
  const next = new Set(seen ?? []);
  for (const row of rows) next.add(row.id);
  if (seen === null || matrix === null) return { show: [], seen: next };
  const show = rows
    .filter((row) => {
      if (seen.has(row.id)) return false;
      const kind = noticeKind(row);
      return kind !== null && matrix[kind].mac;
    })
    .reverse();
  return { show, seen: next };
};

/** The notification text: the notice's first line without its `*project* \`branch\`:` prefix, as the phone push sends it */
export const macNotification = (
  row: NoticeRow
): { title: string; body: string } => ({
  title: 'CDWR Desk',
  body: (row.text.split('\n')[0] ?? '')
    .replace(/^\*[^*]+\*(?: `[^`]*`)?: /, '')
    .trim()
});

export type MacNotifier = {
  /** The desk's control token target; null stops loading the switches */
  setTarget: (target: PushTarget | null) => void;
  /** Each payload of the live `notices` watch */
  onNotices: (rows: readonly NoticeRow[]) => void;
  /** Reads the switches again, after a save on the Notifications tab */
  reload: () => void;
};

export type MacNotifierDeps = {
  /** Whether this desk is the Tauri app; anywhere else the notifier does nothing */
  enabled: () => boolean;
  load: (target: PushTarget) => Promise<NotifyMatrix>;
  permission: () => Promise<boolean>;
  send: (notice: { title: string; body: string }) => Promise<unknown>;
  /** Subscribes to window focus; returns the unsubscribe */
  onFocus: (listener: () => void) => () => void;
};

/** Sends a macOS notification for each new notice whose kind is on in the Mac column */
export const createMacNotifier = (deps: MacNotifierDeps): MacNotifier => {
  let target: PushTarget | null = null;
  let matrix: NotifyMatrix | null = null;
  let seen: Set<string> | null = null;
  let unfocus: (() => void) | null = null;
  let rows: readonly NoticeRow[] = [];
  let loading = false;
  // A load answered after a newer one started, or after the target changed, is dropped
  let generation = 0;

  const reload = (): void => {
    if (!target) return;
    const asked = ++generation;
    loading = true;
    deps
      .load(target)
      .then((loaded) => {
        if (asked !== generation) return;
        matrix = loaded;
        // The notices held while the switches were unread; before the first payload there is nothing to seed
        if (seen !== null) notify(rows);
      })
      .catch(() => {
        // Keeps the switches it had; the next focus or notices payload tries again
      })
      .finally(() => {
        if (asked === generation) loading = false;
      });
  };

  const notify = (next: readonly NoticeRow[]): void => {
    rows = next;
    // With a target but its switches not read yet, new rows wait for them rather than count as seen
    if (seen !== null && target && matrix === null) {
      if (!loading) reload();
      return;
    }
    const result = macNotices(seen, next, matrix);
    seen = result.seen;
    if (result.show.length === 0) return;
    void deps
      .permission()
      .then(async (granted) => {
        // Revoked in System Settings since the switch was turned on: skipped quietly
        if (!granted) return;
        for (const row of result.show) await deps.send(macNotification(row));
      })
      .catch(() => undefined);
  };

  return {
    setTarget: (next) => {
      if (!deps.enabled()) return;
      // Another project's notices are new to this one: its first payload seeds again
      if (next?.supabaseUrl !== target?.supabaseUrl) {
        seen = null;
        rows = [];
      }
      if (
        next?.supabaseUrl !== target?.supabaseUrl ||
        next?.controlToken !== target?.controlToken
      )
        matrix = null;
      target = next;
      generation++;
      loading = false;
      if (next) {
        unfocus ??= deps.onFocus(reload);
        reload();
      } else {
        unfocus?.();
        unfocus = null;
      }
    },
    onNotices: (next) => {
      if (deps.enabled()) notify(next);
    },
    reload
  };
};

export const macNotifier = createMacNotifier({
  enabled: () => isTauri(),
  load: async (target) => (await loadNotifySettings(target, 'mac')).matrix,
  permission: () => platform.notifier.permission(),
  send: (notice) => platform.notifier.send(notice),
  onFocus: (listener) => {
    window.addEventListener('focus', listener);
    return () => window.removeEventListener('focus', listener);
  }
});
