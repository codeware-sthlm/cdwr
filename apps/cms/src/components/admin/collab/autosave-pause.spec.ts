import { vi } from 'vitest';

import {
  PAUSED_AUTOSAVE_MS,
  nudgeAutosave,
  pauseAutosave
} from './autosave-pause';

describe('nudgeAutosave', () => {
  it('updates updatedAt without a value, so nothing is marked modified', () => {
    const dispatch = vi.fn();
    nudgeAutosave({ title: {}, updatedAt: {} }, dispatch);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({
      type: 'UPDATE',
      path: 'updatedAt'
    });
    expect(dispatch.mock.calls[0][0]).not.toHaveProperty('value');
  });

  it('falls back to the first field outside a row', () => {
    const dispatch = vi.fn();
    nudgeAutosave({ 'layout.0.title': {}, title: {} }, dispatch);
    expect(dispatch).toHaveBeenCalledWith({ type: 'UPDATE', path: 'title' });
  });

  it('does nothing without a field', () => {
    const dispatch = vi.fn();
    nudgeAutosave({ 'layout.0.title': {} }, dispatch);
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe('pauseAutosave rerender', () => {
  it('runs after pausing and after restoring', () => {
    const config = { versions: { drafts: { autosave: { interval: 800 } } } };
    const calls: number[] = [];
    const restore = pauseAutosave(config, () =>
      calls.push(config.versions.drafts.autosave.interval)
    );
    restore?.();
    expect(calls).toEqual([PAUSED_AUTOSAVE_MS, 800]);
  });
});

describe('pauseAutosave', () => {
  it('raises the interval and puts the original back', () => {
    const config = { versions: { drafts: { autosave: { interval: 800 } } } };
    const restore = pauseAutosave(config);
    expect(config.versions.drafts.autosave.interval).toBe(PAUSED_AUTOSAVE_MS);
    restore?.();
    expect(config.versions.drafts.autosave.interval).toBe(800);
  });

  it('restores an interval that was not set', () => {
    const config: {
      versions: { drafts: { autosave: { interval?: number } } };
    } = { versions: { drafts: { autosave: {} } } };
    pauseAutosave(config)?.();
    expect(config.versions.drafts.autosave.interval).toBeUndefined();
  });

  it.each([
    ['no versions', {}],
    ['versions off', { versions: false }],
    ['no drafts', { versions: {} }],
    ['autosave off', { versions: { drafts: { autosave: false } } }],
    [
      'autosave on without options',
      { versions: { drafts: { autosave: true } } }
    ],
    ['no config', undefined]
  ])('does nothing with %s', (_name, config) => {
    expect(pauseAutosave(config)).toBeNull();
  });
});
