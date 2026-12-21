import { PAUSED_AUTOSAVE_MS, pauseAutosave } from './autosave-pause';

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
