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
};

export const emptyRoom = (): Room => ({ peers: {} });

export const applyMessage = (
  room: Room,
  message: ServerMessage,
  now: number
): Room => {
  const existing = room.peers[message.from.id];
  const tabs = { ...existing?.tabs };

  if (message.type === 'leave') {
    delete tabs[message.tab];
    const peers = { ...room.peers };
    if (Object.keys(tabs).length === 0) {
      delete peers[message.from.id];
    } else {
      peers[message.from.id] = { peer: message.from, tabs };
    }
    return { peers };
  }

  const previous = tabs[message.tab];
  if (message.type === 'pointer') {
    // Sends can overtake each other: a pointer behind its tab's leave must
    // not bring the tab back. A live tab's hello or state comes within 10 s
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
    peers: { ...room.peers, [message.from.id]: { peer: message.from, tabs } }
  };
};

/** Drops silent tabs and empty peers; returns `room` itself when unchanged. */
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

  return changed ? { peers } : room;
};

export type PeerView = {
  peer: Peer;
  focus: string | null;
  idle: boolean;
  pointer: Pointer | null;
  tabs: number;
};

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
