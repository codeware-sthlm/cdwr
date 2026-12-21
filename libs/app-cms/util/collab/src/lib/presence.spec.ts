import { describe, expect, it } from 'vitest';

import { PEER_TTL_MS } from './constants';
import {
  applyMessage,
  emptyRoom,
  expire,
  isPresenceMessage,
  otherTabCount,
  peerViews,
  roomTabIds
} from './presence';
import type { Peer, ServerMessage } from './protocol';

const ada: Peer = { id: '1', name: 'Ada', color: '#e11d48' };
const bob: Peer = { id: '2', name: 'Bob', color: '#0284c7' };

const hello = (
  from: Peer,
  tab: string,
  focus: string | null = null,
  idle = false
): ServerMessage => ({
  type: 'hello',
  tab,
  state: { focus, idle },
  from,
  at: 0
});

const pointer = (from: Peer, tab: string, x = 0.5): ServerMessage => ({
  type: 'pointer',
  tab,
  pointer: { path: 'title', x, y: 0.5 },
  from,
  at: 0
});

describe('isPresenceMessage', () => {
  it('is true for the presence messages only', () => {
    expect(isPresenceMessage(hello(ada, 'a'))).toBe(true);
    expect(isPresenceMessage(pointer(ada, 'a'))).toBe(true);
    expect(
      isPresenceMessage({ type: 'leave', tab: 'a', from: ada, at: 0 })
    ).toBe(true);
    expect(
      isPresenceMessage({ type: 'saved', versionId: 1, from: ada, at: 0 })
    ).toBe(false);
    expect(
      isPresenceMessage({
        type: 'sync-request',
        tab: 'a',
        locale: null,
        request: 'r1',
        from: ada,
        at: 0
      })
    ).toBe(false);
  });
});

describe('applyMessage', () => {
  it('adds a peer on hello', () => {
    const room = applyMessage(emptyRoom(), hello(ada, 'a', 'title'), 100);
    expect(peerViews(room)).toEqual([
      { peer: ada, focus: 'title', idle: false, pointer: null, tabs: 1 }
    ]);
  });

  it('does not mutate the previous room', () => {
    const before = emptyRoom();
    applyMessage(before, hello(ada, 'a'), 100);
    expect(before).toEqual({ peers: {}, left: {} });
  });

  it('ignores a state behind its tab leave, until the tab says hello again', () => {
    const leave: ServerMessage = { type: 'leave', tab: 'a', from: ada, at: 0 };
    const state: ServerMessage = { ...hello(ada, 'a', 'body'), type: 'state' };

    let room = applyMessage(emptyRoom(), hello(ada, 'a', 'title'), 100);
    room = applyMessage(room, leave, 110);
    expect(applyMessage(room, state, 120)).toBe(room);

    room = applyMessage(room, hello(ada, 'a', 'title'), 130);
    room = applyMessage(room, state, 140);
    expect(peerViews(room)[0]?.focus).toBe('body');
  });

  it('takes a state of a tab it never saw, such as one already here', () => {
    const state: ServerMessage = { ...hello(ada, 'a', 'body'), type: 'state' };
    expect(peerViews(applyMessage(emptyRoom(), state, 100))).toHaveLength(1);
  });

  it('state updates focus and keeps the pointer', () => {
    let room = applyMessage(emptyRoom(), hello(ada, 'a'), 100);
    room = applyMessage(room, pointer(ada, 'a'), 110);
    room = applyMessage(
      room,
      { ...hello(ada, 'a', 'body'), type: 'state' },
      120
    );
    const [view] = peerViews(room);
    expect(view?.focus).toBe('body');
    expect(view?.pointer).toEqual({ path: 'title', x: 0.5, y: 0.5 });
  });

  it('ignores a pointer of an unknown tab, such as one behind its leave', () => {
    const empty = emptyRoom();
    expect(applyMessage(empty, pointer(ada, 'a'), 100)).toBe(empty);

    let room = applyMessage(empty, hello(ada, 'a', 'title'), 100);
    room = applyMessage(
      room,
      { type: 'leave', tab: 'a', from: ada, at: 0 },
      110
    );
    expect(applyMessage(room, pointer(ada, 'a'), 120)).toBe(room);
  });

  it('pointer keeps the focus', () => {
    let room = applyMessage(emptyRoom(), hello(ada, 'a', 'title'), 110);
    room = applyMessage(room, pointer(ada, 'a', 0.9), 120);
    expect(peerViews(room)[0]?.focus).toBe('title');
  });

  it('a null pointer clears it', () => {
    let room = applyMessage(emptyRoom(), hello(ada, 'a', 'title'), 90);
    room = applyMessage(room, pointer(ada, 'a'), 100);
    room = applyMessage(
      room,
      { type: 'pointer', tab: 'a', pointer: null, from: ada, at: 0 },
      110
    );
    expect(peerViews(room)[0]?.pointer).toBeNull();
  });

  it('refreshes the peer name and colour', () => {
    let room = applyMessage(emptyRoom(), hello(ada, 'a'), 100);
    room = applyMessage(
      room,
      hello({ ...ada, name: 'Ada L', color: '#000000' }, 'a'),
      110
    );
    expect(peerViews(room)[0]?.peer).toEqual({
      id: '1',
      name: 'Ada L',
      color: '#000000'
    });
  });

  it('leave removes the tab, and the peer with its last tab', () => {
    let room = applyMessage(emptyRoom(), hello(ada, 'a'), 100);
    room = applyMessage(room, hello(ada, 'b'), 100);
    const leave = (tab: string): ServerMessage => ({
      type: 'leave',
      tab,
      from: ada,
      at: 0
    });
    room = applyMessage(room, leave('a'), 110);
    expect(peerViews(room)[0]?.tabs).toBe(1);
    room = applyMessage(room, leave('b'), 120);
    expect(room.peers).toEqual({});
  });

  it('leave of an unknown peer leaves the room empty', () => {
    const room = applyMessage(
      emptyRoom(),
      { type: 'leave', tab: 'a', from: ada, at: 0 },
      100
    );
    expect(room.peers).toEqual({});
  });
});

describe('expire', () => {
  it('keeps a tab at the ttl boundary and drops it after', () => {
    const room = applyMessage(emptyRoom(), hello(ada, 'a'), 1000);
    expect(expire(room, 1000 + PEER_TTL_MS)).toBe(room);
    expect(expire(room, 1000 + PEER_TTL_MS + 1).peers).toEqual({});
  });

  it('returns the same object when nothing changed', () => {
    const room = applyMessage(emptyRoom(), hello(ada, 'a'), 1000);
    expect(expire(room, 1001)).toBe(room);
  });

  it('drops only the silent tab of a peer', () => {
    let room = applyMessage(emptyRoom(), hello(ada, 'a'), 1000);
    room = applyMessage(room, hello(ada, 'b'), 20_000);
    const next = expire(room, 20_001);
    expect(peerViews(next)[0]?.tabs).toBe(1);
  });

  it('forgets a leave after the ttl', () => {
    let room = applyMessage(emptyRoom(), hello(ada, 'a'), 1000);
    room = applyMessage(
      room,
      { type: 'leave', tab: 'a', from: ada, at: 0 },
      1000
    );
    expect(expire(room, 1000 + PEER_TTL_MS)).toBe(room);
    expect(expire(room, 1000 + PEER_TTL_MS + 1).left).toEqual({});
  });

  it('honours a custom ttl', () => {
    const room = applyMessage(emptyRoom(), hello(ada, 'a'), 0);
    expect(expire(room, 6, 5).peers).toEqual({});
  });
});

describe('peerViews', () => {
  it('shows two tabs once, the most active winning', () => {
    let room = applyMessage(emptyRoom(), hello(ada, 'a', 'title'), 100);
    room = applyMessage(room, hello(ada, 'b', 'body'), 200);
    expect(peerViews(room)).toHaveLength(1);
    expect(peerViews(room)[0]).toMatchObject({ focus: 'body', tabs: 2 });
    room = applyMessage(room, pointer(ada, 'a'), 300);
    expect(peerViews(room)[0]).toMatchObject({ focus: 'title', tabs: 2 });
  });

  it('breaks an activity tie by the latest message', () => {
    let room = applyMessage(emptyRoom(), hello(ada, 'a', 'title', true), 100);
    room = applyMessage(room, hello(ada, 'b', 'body', true), 200);
    expect(peerViews(room)[0]?.focus).toBe('body');
  });

  it('an idle state does not count as activity', () => {
    let room = applyMessage(emptyRoom(), hello(ada, 'a', 'title'), 100);
    room = applyMessage(room, hello(ada, 'b', 'body', true), 200);
    expect(peerViews(room)[0]).toMatchObject({ focus: 'title', idle: false });
  });

  it('reports idle', () => {
    const room = applyMessage(emptyRoom(), hello(ada, 'a', null, true), 100);
    expect(peerViews(room)[0]?.idle).toBe(true);
  });

  it('excludes self and sorts by name then id', () => {
    const zed: Peer = { id: '0', name: 'Ada', color: '#000000' };
    let room = applyMessage(emptyRoom(), hello(bob, 'b'), 100);
    room = applyMessage(room, hello(ada, 'a'), 100);
    room = applyMessage(room, hello(zed, 'z'), 100);
    expect(peerViews(room).map((v) => v.peer.id)).toEqual(['0', '1', '2']);
    expect(peerViews(room, '1').map((v) => v.peer.id)).toEqual(['0', '2']);
  });
});

describe('otherTabCount', () => {
  it('counts every tab but the own, own user included', () => {
    let room = applyMessage(emptyRoom(), hello(ada, 'a'), 100);
    expect(otherTabCount(room, 'a')).toBe(0);
    room = applyMessage(room, hello(ada, 'a2'), 100);
    room = applyMessage(room, hello(bob, 'b'), 100);
    expect(otherTabCount(room, 'a')).toBe(2);
    expect(otherTabCount(room, 'unknown')).toBe(3);
  });
});

describe('roomTabIds', () => {
  it('lists every tab, the own included', () => {
    let room = applyMessage(emptyRoom(), hello(ada, 'a'), 100);
    room = applyMessage(room, hello(ada, 'a2'), 100);
    room = applyMessage(room, hello(bob, 'b'), 100);
    expect(roomTabIds(room).sort()).toEqual(['a', 'a2', 'b']);
    expect(roomTabIds(emptyRoom())).toEqual([]);
  });
});
