import { describe, expect, it, vi } from 'vitest';

import type { NotifyMatrix, PushTarget } from '../push';
import type { NoticeRow } from '../supabase';

import {
  type MacNotifierDeps,
  createMacNotifier,
  macNotices,
  macNotification,
  noticeKind
} from './mac-notices';
import { NOTIFY_EVENTS } from './notify-events';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false }));

const row = (id: string, push?: unknown, text = `text ${id}`): NoticeRow =>
  ({
    id,
    at: '2026-01-01T00:00:00Z',
    host: 'host',
    level: 'info',
    source: 'tick',
    ticket: null,
    text,
    state: 'sent',
    forwarded_at: null,
    received_at: '2026-01-01T00:00:00Z',
    push
  }) as unknown as NoticeRow;

/** Every kind off in the Mac column, but the ones named */
const matrix = (macOn: readonly string[] = []): NotifyMatrix =>
  Object.fromEntries(
    NOTIFY_EVENTS.map((event) => [
      event,
      { mac: macOn.includes(event), phone: false, slack: false }
    ])
  ) as NotifyMatrix;

const TARGET: PushTarget = {
  supabaseUrl: 'https://x.supabase.co',
  controlToken: 't'
};

describe('noticeKind', () => {
  it('reads the push column and rejects unknown kinds', () => {
    expect(noticeKind(row('a', 'deploy'))).toBe('deploy');
    expect(noticeKind(row('a', 'nope'))).toBeNull();
    expect(noticeKind(row('a'))).toBeNull();
    expect(noticeKind(row('a', null))).toBeNull();
  });
});

describe('macNotices', () => {
  it('only seeds on the first payload', () => {
    const result = macNotices(
      null,
      [row('a', 'deploy'), row('b', 'deploy')],
      matrix(['deploy'])
    );
    expect(result.show).toEqual([]);
    expect([...result.seen].sort()).toEqual(['a', 'b']);
  });

  it('shows a kind that is on in the Mac column', () => {
    const rows = [row('a', 'deploy')];
    expect(macNotices(new Set(), rows, matrix(['deploy'])).show).toEqual(rows);
  });

  it('skips a kind that is off', () => {
    const result = macNotices(
      new Set(),
      [row('a', 'sentry')],
      matrix(['deploy'])
    );
    expect(result.show).toEqual([]);
    expect(result.seen.has('a')).toBe(true);
  });

  it('never shows a row with no or an unknown push kind', () => {
    const all = matrix(NOTIFY_EVENTS);
    const result = macNotices(
      new Set(),
      [row('a'), row('b', 'unknown'), row('c', null)],
      all
    );
    expect(result.show).toEqual([]);
    expect([...result.seen].sort()).toEqual(['a', 'b', 'c']);
  });

  it('does not show an id it has seen', () => {
    const result = macNotices(
      new Set(['a']),
      [row('b', 'deploy'), row('a', 'deploy')],
      matrix(['deploy'])
    );
    expect(result.show.map((r) => r.id)).toEqual(['b']);
  });

  it('shows nothing without a matrix but marks the rows seen', () => {
    const result = macNotices(new Set(['z']), [row('a', 'deploy')], null);
    expect(result.show).toEqual([]);
    expect([...result.seen].sort()).toEqual(['a', 'z']);
  });

  it('answers oldest first from a newest first input', () => {
    const result = macNotices(
      new Set(),
      [row('new', 'deploy'), row('mid', 'deploy'), row('old', 'deploy')],
      matrix(['deploy'])
    );
    expect(result.show.map((r) => r.id)).toEqual(['old', 'mid', 'new']);
  });
});

describe('macNotification', () => {
  it('titles it CDWR Desk and takes the first line of the text', () => {
    expect(macNotification(row('a', 'deploy', 'Deploy failed\nmore'))).toEqual({
      title: 'CDWR Desk',
      body: 'Deploy failed'
    });
  });

  it('drops the Slack prefix, as the phone push does', () => {
    expect(
      macNotification(row('a', 'deploy', '*cdwr* `main`: Deploy failed')).body
    ).toBe('Deploy failed');
  });
});

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

const setup = (o: Partial<MacNotifierDeps> = {}) => {
  const listeners: Array<() => void> = [];
  const unsubscribe = vi.fn();
  const deps = {
    enabled: () => true,
    load: vi.fn(() => Promise.resolve(matrix(['deploy']))),
    permission: vi.fn(() => Promise.resolve(true)),
    send: vi.fn(() => Promise.resolve(true)),
    onFocus: vi.fn((listener: () => void) => {
      listeners.push(listener);
      return unsubscribe;
    }),
    ...o
  } satisfies MacNotifierDeps;
  return { deps, listeners, unsubscribe, notifier: createMacNotifier(deps) };
};

describe('createMacNotifier', () => {
  it('does nothing when it is not enabled', async () => {
    const { deps, notifier } = setup({ enabled: () => false });
    notifier.setTarget(TARGET);
    notifier.onNotices([row('a', 'deploy')]);
    notifier.onNotices([row('b', 'deploy'), row('a', 'deploy')]);
    await flush();
    expect(deps.load).not.toHaveBeenCalled();
    expect(deps.onFocus).not.toHaveBeenCalled();
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('loads and subscribes to focus once, loads on focus, unsubscribes on null', async () => {
    const { deps, listeners, unsubscribe, notifier } = setup();
    notifier.setTarget(TARGET);
    notifier.setTarget(TARGET);
    expect(deps.onFocus).toHaveBeenCalledTimes(1);
    expect(deps.load).toHaveBeenCalledTimes(2);
    expect(deps.load).toHaveBeenCalledWith(TARGET);
    listeners[0]?.();
    expect(deps.load).toHaveBeenCalledTimes(3);
    notifier.setTarget(null);
    expect(unsubscribe).toHaveBeenCalledOnce();
    await flush();
  });

  it('seeds on the first payload, then sends a new row of an enabled kind once', async () => {
    const { deps, notifier } = setup();
    notifier.setTarget(TARGET);
    await flush();
    notifier.onNotices([row('a', 'deploy')]);
    await flush();
    expect(deps.send).not.toHaveBeenCalled();
    const next = [row('b', 'deploy', 'Deploy failed\nx'), row('a', 'deploy')];
    notifier.onNotices(next);
    await flush();
    notifier.onNotices(next);
    await flush();
    expect(deps.send).toHaveBeenCalledOnce();
    expect(deps.send).toHaveBeenCalledWith({
      title: 'CDWR Desk',
      body: 'Deploy failed'
    });
  });

  it('holds new rows while the switches load, then shows them', async () => {
    const late = deferred<NotifyMatrix>();
    const { deps, notifier } = setup({ load: vi.fn(() => late.promise) });
    notifier.setTarget(TARGET);
    notifier.onNotices([]);
    notifier.onNotices([row('a', 'deploy')]);
    await flush();
    expect(deps.send).not.toHaveBeenCalled();
    late.resolve(matrix(['deploy']));
    await flush();
    expect(deps.send).toHaveBeenCalledOnce();
  });

  it('seeds again when the desk moves to another project', async () => {
    const { deps, notifier } = setup();
    notifier.setTarget(TARGET);
    await flush();
    notifier.onNotices([row('a', 'deploy')]);
    notifier.setTarget({ ...TARGET, supabaseUrl: 'https://other.supabase.co' });
    await flush();
    notifier.onNotices([row('b', 'deploy'), row('c', 'deploy')]);
    await flush();
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('sends nothing for a kind that is off', async () => {
    const { deps, notifier } = setup();
    notifier.setTarget(TARGET);
    await flush();
    notifier.onNotices([]);
    notifier.onNotices([row('a', 'sentry')]);
    await flush();
    expect(deps.permission).not.toHaveBeenCalled();
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('sends nothing when the permission is gone', async () => {
    const { deps, notifier } = setup({
      permission: vi.fn(() => Promise.resolve(false))
    });
    notifier.setTarget(TARGET);
    await flush();
    notifier.onNotices([]);
    notifier.onNotices([row('a', 'deploy')]);
    await flush();
    expect(deps.permission).toHaveBeenCalledOnce();
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('drops a load answered after the target changed', async () => {
    const late = deferred<NotifyMatrix>();
    const { deps, notifier } = setup({
      load: vi.fn(() => late.promise)
    });
    notifier.setTarget(TARGET);
    notifier.setTarget(null);
    late.resolve(matrix(['deploy']));
    await flush();
    notifier.onNotices([]);
    notifier.onNotices([row('a', 'deploy')]);
    await flush();
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('drops an older load answered after a newer one', async () => {
    const first = deferred<NotifyMatrix>();
    const second = deferred<NotifyMatrix>();
    const load = vi
      .fn<MacNotifierDeps['load']>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { deps, notifier } = setup({ load });
    notifier.setTarget(TARGET);
    notifier.reload();
    second.resolve(matrix());
    await flush();
    first.resolve(matrix(['deploy']));
    await flush();
    notifier.onNotices([]);
    notifier.onNotices([row('a', 'deploy')]);
    await flush();
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('reloads on reload()', async () => {
    const { deps, notifier } = setup();
    notifier.setTarget(TARGET);
    notifier.reload();
    expect(deps.load).toHaveBeenCalledTimes(2);
    await flush();
  });
});
