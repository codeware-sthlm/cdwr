import {
  type ReactNode,
  useEffect,
  useState,
  useSyncExternalStore
} from 'react';

import type { ActivityPayload, DeskMarkRow } from '../supabase';

import {
  SEEN_STORAGE_KEY,
  effectiveMark,
  readOverviewSeen,
  seenToSend,
  writeOverviewSeen
} from './view/seen';

// The Activity mark kept in localStorage, for a desk without a control token, and the hooks that read and move it

const listeners = new Set<() => void>();

/** The stored mark, an ISO time; null when none is kept or storage cannot be read */
export const readLocalSeen = (): string | null => {
  try {
    return globalThis.localStorage?.getItem(SEEN_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
};

/** Keeps the mark and tells the badge; a storage that refuses the write leaves it as it was */
export const writeLocalSeen = (at: string): void => {
  try {
    globalThis.localStorage?.setItem(SEEN_STORAGE_KEY, at);
  } catch {
    return;
  }
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  // Another tab of the desk moved it
  const onStorage = (e: StorageEvent) => {
    if (e.key === SEEN_STORAGE_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
};

/** The Activity mark in ms, from the shared row or this device's storage; null when there is none */
export const useActivityMark = (
  marks: readonly DeskMarkRow[] | null
): number | null => {
  const stored = useSyncExternalStore(subscribe, readLocalSeen, () => null);
  return effectiveMark(marks, stored);
};

const subscribeVisibility = (listener: () => void): (() => void) => {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
};

const isVisible = (): boolean => document.visibilityState !== 'hidden';

// When a mark was last sent, so one visit sends at most one a minute
let lastSentAt: number | null = null;

/**
 * Moves the mark to the newest agent row while the Activity page is `shown` and the desk is on
 * screen: at once when it is later than the mark, else after the throttle, and not at all when
 * there is nothing newer. A desk left open in a background tab clears no badge.
 */
export const useActivitySeen = (
  shown: boolean,
  activity: ActivityPayload | null,
  mark: number | null,
  send: (at: string) => void
): void => {
  const visible = useSyncExternalStore(
    subscribeVisibility,
    isVisible,
    () => false
  );
  useEffect(() => {
    if (!shown || !visible) return;
    const next = seenToSend(activity, mark, lastSentAt, Date.now());
    if (!next) return;
    const go = () => {
      lastSentAt = Date.now();
      send(next.at);
    };
    if (next.waitMs === 0) {
      go();
      return;
    }
    const id = setTimeout(go, next.waitMs);
    return () => clearTimeout(id);
  }, [shown, visible, activity, mark, send]);
};

/** The Overview mark in ms, read when the Overview shows; the mark moves to now when it is left, or the page is closed or hidden, and a hidden tab that comes back counts from the mark it wrote */
export const useOverviewSeen = (): number | null => {
  const [mark, setMark] = useState(readOverviewSeen);
  useEffect(() => {
    // The mark written when the tab turned hidden, taken up when it shows again
    let hiddenAt: number | null = null;
    const write = () => writeOverviewSeen(Date.now());
    const onHide = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        writeOverviewSeen(hiddenAt);
      } else if (hiddenAt !== null) {
        setMark(hiddenAt);
        hiddenAt = null;
      }
    };
    window.addEventListener('pagehide', write);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', write);
      document.removeEventListener('visibilitychange', onHide);
      write();
    };
  }, []);
  return mark;
};

/** Keeps the Overview mark across the layout switch: mounted once around both layouts, so one leaving does not write the mark */
export const OverviewSeen = ({
  children
}: {
  children: (mark: number | null) => ReactNode;
}): ReactNode => children(useOverviewSeen());
