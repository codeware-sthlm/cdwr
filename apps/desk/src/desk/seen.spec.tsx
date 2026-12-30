// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useOverviewSeen } from './seen';
import { OVERVIEW_SEEN_KEY } from './view/seen';

const T0 = Date.parse('2026-12-30T10:00:00Z');

let kept: Record<string, string> = {};
let visibility: DocumentVisibilityState = 'visible';

beforeEach(() => {
  kept = {};
  visibility = 'visible';
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept[key] ?? null,
    setItem: (key: string, value: string) => {
      kept[key] = value;
    }
  });
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibility
  });
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const stored = () => kept[OVERVIEW_SEEN_KEY];

describe('useOverviewSeen', () => {
  it('reads the mark at mount and keeps it while the Overview shows', () => {
    kept[OVERVIEW_SEEN_KEY] = '2026-12-29T22:10:00.000Z';
    const { result } = renderHook(() => useOverviewSeen());
    expect(result.current).toBe(Date.parse('2026-12-29T22:10:00Z'));
    window.dispatchEvent(new Event('pagehide'));
    expect(stored()).toBe(new Date(T0).toISOString());
    expect(result.current).toBe(Date.parse('2026-12-29T22:10:00Z'));
  });

  it('moves the mark to now when the Overview is left', () => {
    const { unmount } = renderHook(() => useOverviewSeen());
    expect(stored()).toBeUndefined();
    unmount();
    expect(stored()).toBe(new Date(T0).toISOString());
  });

  it('moves the mark when the page is closed or reloaded', () => {
    renderHook(() => useOverviewSeen());
    window.dispatchEvent(new Event('pagehide'));
    expect(stored()).toBe(new Date(T0).toISOString());
  });

  it('moves the mark when the page turns hidden, and not when it turns visible', () => {
    renderHook(() => useOverviewSeen());
    document.dispatchEvent(new Event('visibilitychange'));
    expect(stored()).toBeUndefined();
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(stored()).toBe(new Date(T0).toISOString());
  });

  it('counts from the mark it wrote when a hidden tab comes back', () => {
    kept[OVERVIEW_SEEN_KEY] = '2026-12-29T22:10:00.000Z';
    const { result } = renderHook(() => useOverviewSeen());
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(result.current).toBe(Date.parse('2026-12-29T22:10:00Z'));
    vi.setSystemTime(T0 + 60_000);
    visibility = 'visible';
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current).toBe(T0);
  });

  it('stops listening once the Overview is left', () => {
    const { unmount } = renderHook(() => useOverviewSeen());
    unmount();
    vi.setSystemTime(T0 + 60_000);
    window.dispatchEvent(new Event('pagehide'));
    expect(stored()).toBe(new Date(T0).toISOString());
  });
});
