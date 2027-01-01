import { vi } from 'vitest';

import { createStarredStore, readStarredFor } from './use-starred-collections';

vi.mock('@payloadcms/ui', () => ({
  useAuth: vi.fn(),
  usePreferences: vi.fn()
}));

describe('createStarredStore', () => {
  it('starts empty', () => {
    expect(createStarredStore().get()).toBeUndefined();
  });

  it('tells set-to-empty from unset', () => {
    const store = createStarredStore();
    store.set({ userId: 1, value: [] });
    expect(store.get()).toEqual({ userId: 1, value: [] });
  });

  it('notifies every subscriber on set', () => {
    const store = createStarredStore();
    const a = vi.fn();
    const b = vi.fn();
    store.subscribe(a);
    store.subscribe(b);
    store.set({ userId: 1, value: ['pages'] });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('stops notifying after unsubscribe', () => {
    const store = createStarredStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    unsubscribe();
    store.set({ userId: 1, value: ['pages'] });
    expect(listener).not.toHaveBeenCalled();
  });

  it('keeps the same entry reference until it changes', () => {
    const store = createStarredStore();
    store.set({ userId: 1, value: ['pages'] });
    expect(store.get()).toBe(store.get());
  });

  it('can be cleared', () => {
    const store = createStarredStore();
    store.set({ userId: 1, value: ['pages'] });
    store.set(undefined);
    expect(store.get()).toBeUndefined();
  });
});

describe('readStarredFor', () => {
  const fallback = ['media' as const];

  it('falls back when nothing is stored', () => {
    expect(readStarredFor(undefined, 1, fallback)).toBe(fallback);
  });

  it('returns the value of the same owner', () => {
    const value = ['pages' as const];
    expect(readStarredFor({ userId: 1, value }, 1, fallback)).toBe(value);
  });

  it('keeps a stored "never chosen" for the same owner', () => {
    expect(
      readStarredFor({ userId: 1, value: undefined }, 1, fallback)
    ).toBeUndefined();
  });

  it('falls back when another user owns the value', () => {
    expect(readStarredFor({ userId: 1, value: ['pages'] }, 2, fallback)).toBe(
      fallback
    );
  });

  it('falls back when logged out', () => {
    expect(
      readStarredFor({ userId: 1, value: ['pages'] }, undefined, fallback)
    ).toBe(fallback);
  });
});
