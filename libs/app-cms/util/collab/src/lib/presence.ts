import { PEER_TTL_MS } from './constants';
import type { Peer, Pointer, ServerMessage } from './protocol';

export type TabState = {
  focus: string | null;
  idle: boolean;
  pointer: Pointer | null;
  /** When the last message of any kind arrived. */
  seenAt: number;
  /** When the tab was last active: a non-idle state or a pointer move. */
  activeAt: number;
};

export type Room = {
  /** Keyed by peer id. */
  peers: Record<string, { peer: Peer; tabs: Record<string, TabState> }>;
  /** When each tab left, keyed by {@link tabKey}, kept for the peer ttl. */
  left: Record<string, number>;
};

export const emptyRoom = (): Room => ({ peers: {}, left: {} });

const tabKey = (peerId: string, tab: string) => `${peerId}\n${tab}`;

/** True for the messages that carry presence; the rest are edits and notices. */
export const isPresenceMessage = (
  message: ServerMessage
): message is Extract<
  ServerMessage,
  { type: 'hello' | 'state' | 'pointer' | 'leave' }
> =>
  message.type === 'hello' ||
  message.type === 'state' ||
  message.type === 'pointer' ||
  message.type === 'leave';

/** Applies a presence message; any other type leaves the room as is. */
export const applyMessage = (
  room: Room,
  message: ServerMessage,
  now: number
): Room => {
  if (!isPresenceMessage(message)) {
    return room;
  }
  const existing = room.peers[message.from.id];
  const tabs = { ...existing?.tabs };
  const key = tabKey(message.from.id, message.tab);

  if (message.type === 'leave') {
    delete tabs[message.tab];
    const peers = { ...room.peers };
    if (Object.keys(tabs).length === 0) {
      delete peers[message.from.id];
    } else {
      peers[message.from.id] = { peer: message.from, tabs };
    }
    return { peers, left: { ...room.left, [key]: now } };
  }

  // Sends can overtake each other: a pointer or state behind its tab's leave
  // must not bring the tab back. Only a hello does, as a tab sends one when it
  // opens its stream again
  const previous = tabs[message.tab];
  let left = room.left;
  if (message.type === 'hello') {
    if (key in left) {
      left = { ...left };
      delete left[key];
    }
  } else if (!previous && key in left) {
    return room;
  }

  if (message.type === 'pointer') {
    // Nor does a pointer of an unknown tab: a live tab's hello or state comes
    // within 10 s
    if (!previous) {
      return room;
    }
    tabs[message.tab] = {
      focus: previous.focus,
      idle: previous.idle,
      pointer: message.pointer,
      seenAt: now,
      activeAt: now
    };
  } else {
    tabs[message.tab] = {
      focus: message.state.focus,
      idle: message.state.idle,
      pointer: previous?.pointer ?? null,
      seenAt: now,
      activeAt: message.state.idle ? (previous?.activeAt ?? 0) : now
    };
  }

  return {
    peers: { ...room.peers, [message.from.id]: { peer: message.from, tabs } },
    left
  };
};

/**
 * Drops silent tabs, empty peers and old leaves; returns `room` itself when
 * unchanged.
 */
export const expire = (
  room: Room,
  now: number,
  ttl: number = PEER_TTL_MS
): Room => {
  let changed = false;
  const peers: Room['peers'] = {};

  for (const [id, entry] of Object.entries(room.peers)) {
    const tabs: Record<string, TabState> = {};
    for (const [tab, state] of Object.entries(entry.tabs)) {
      if (now - state.seenAt > ttl) {
        changed = true;
      } else {
        tabs[tab] = state;
      }
    }
    if (Object.keys(tabs).length === 0) {
      changed = true;
    } else if (Object.keys(tabs).length === Object.keys(entry.tabs).length) {
      peers[id] = entry;
    } else {
      peers[id] = { peer: entry.peer, tabs };
    }
  }

  const left: Room['left'] = {};
  for (const [key, at] of Object.entries(room.left)) {
    if (now - at > ttl) {
      changed = true;
    } else {
      left[key] = at;
    }
  }

  return changed ? { peers, left } : room;
};

export type PeerView = {
  peer: Peer;
  focus: string | null;
  idle: boolean;
  pointer: Pointer | null;
  tabs: number;
};

/** The tabs in the room other than `ownTab`, the own user's other tabs included. */
export const otherTabCount = (room: Room, ownTab: string): number =>
  Object.values(room.peers).reduce(
    (count, { tabs }) =>
      count + Object.keys(tabs).filter((tab) => tab !== ownTab).length,
    0
  );

/** The ids of all tabs in the room, the own one included. */
export const roomTabIds = (room: Room): string[] =>
  Object.values(room.peers).flatMap(({ tabs }) => Object.keys(tabs));

/** One view per peer, taken from its most active tab, `selfId` left out. */
export const peerViews = (room: Room, selfId?: string): PeerView[] =>
  Object.entries(room.peers)
    .filter(([id]) => id !== selfId)
    .flatMap(([, { peer, tabs }]) => {
      const list = Object.values(tabs);
      const best = list.reduce<TabState | undefined>(
        (top, tab) =>
          !top ||
          tab.activeAt > top.activeAt ||
          (tab.activeAt === top.activeAt && tab.seenAt > top.seenAt)
            ? tab
            : top,
        undefined
      );
      return best
        ? [
            {
              peer,
              focus: best.focus,
              idle: best.idle,
              pointer: best.pointer,
              tabs: list.length
            }
          ]
        : [];
    })
    .sort(
      (a, b) =>
        a.peer.name.localeCompare(b.peer.name) ||
        a.peer.id.localeCompare(b.peer.id)
    );
