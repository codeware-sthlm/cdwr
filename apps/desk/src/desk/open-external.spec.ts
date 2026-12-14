// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { openUrl } = vi.hoisted(() => ({ openUrl: vi.fn() }));

vi.mock('../platform', () => ({ platform: { openUrl } }));

const { openExternal, store } = await import('./actions');

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  openUrl.mockReset();
  store.state.refusedOpen = null;
});

describe('openExternal', () => {
  it('names the host of a refused link until a link opens', async () => {
    openUrl.mockRejectedValueOnce(new Error('not allowed'));
    openExternal('https://example.com/a?b=1');
    await settle();
    expect(store.state.refusedOpen).toBe('example.com');

    openUrl.mockResolvedValueOnce(undefined);
    openExternal('https://github.com/codeware-sthlm/cdwr/pull/9');
    await settle();
    expect(store.state.refusedOpen).toBeNull();
  });

  it('falls back to the address when it does not parse', async () => {
    openUrl.mockRejectedValueOnce(new Error('not allowed'));
    openExternal('not a url');
    await settle();
    expect(store.state.refusedOpen).toBe('not a url');
  });
});

describe('openExternal, more than one click', () => {
  it('keeps the outcome of the latest click', async () => {
    let refuse: (reason: unknown) => void = () => undefined;
    openUrl.mockReturnValueOnce(
      new Promise((_, reject) => {
        refuse = reject;
      })
    );
    openUrl.mockResolvedValueOnce(undefined);
    openExternal('https://example.com/a');
    openExternal('https://github.com/codeware-sthlm/cdwr');
    await settle();
    refuse(new Error('not allowed'));
    await settle();
    expect(store.state.refusedOpen).toBeNull();
  });

  it('ignores an empty address', async () => {
    store.state.refusedOpen = 'example.com';
    openExternal('');
    await settle();
    expect(openUrl).not.toHaveBeenCalled();
    expect(store.state.refusedOpen).toBe('example.com');
  });
});
