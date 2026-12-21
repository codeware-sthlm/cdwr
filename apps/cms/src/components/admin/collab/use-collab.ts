'use client';

import {
  type ClientMessage,
  type EditMessage,
  HEARTBEAT_MS,
  HIDDEN_CLOSE_MS,
  type Peer,
  type PeerView,
  type Pointer,
  type ServerMessage,
  applyMessage,
  createThrottle,
  emptyRoom,
  expire,
  isIdle,
  otherTabCount,
  parseServerMessage,
  peerSchema,
  peerViews,
  roomTabIds
} from '@codeware/app-cms/util/collab';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { boxForElement, pathFromElement, relativePoint } from './field-dom';

/** Longest field path the server accepts. */
const MAX_PATH = 256;

/** The wait before a failed stream is opened again, doubling up to the max */
const FIRST_REOPEN_MS = 5000;
const MAX_REOPEN_MS = 60_000;

const newTabId = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replaceAll('-', '')
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

const fieldPath = (el: EventTarget | null): string | null => {
  const path = el instanceof Element ? pathFromElement(el) : null;
  return path && path.length <= MAX_PATH ? path : null;
};

const isPresenceType = (type: ServerMessage['type']): boolean =>
  type === 'hello' ||
  type === 'state' ||
  type === 'pointer' ||
  type === 'leave';

export type ServerMessageListener = (message: ServerMessage) => void;

export type Collab = {
  /** The viewer's own identity, once the stream has opened. */
  self: Peer | null;
  selfId: string | null;
  /** Everyone else on the document. */
  peers: PeerView[];
  connected: boolean;
  /** This tab's id in the room. */
  tab: string;
  /** Tabs in the room other than this one, the viewer's own included. */
  otherTabs: number;
  /** The ids of all tabs in the room now, the own one included. */
  roomTabs: () => string[];
  /** Posts an edit-family message; `null` on a network error. */
  postEdit: (message: EditMessage) => Promise<Response | null>;
  /** Listens to the edit-family and `saved` messages of the same stream. */
  subscribe: (listener: ServerMessageListener) => () => void;
};

/**
 * Shares this tab's presence on a document and collects everyone else's:
 * focused field, pointer over a field, and idle state, over one event stream
 * and POSTs. Failures are silent; the stream reconnects by itself.
 */
export const useCollab = (collection: string, id: string): Collab => {
  const [self, setSelf] = useState<Peer | null>(null);
  const [room, setRoom] = useState(emptyRoom);
  const [connected, setConnected] = useState(false);
  // CollabPresence keys the hook's owner by document, so one id per document
  const [tab] = useState(newTabId);
  const base = `/api/collab/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`;
  const listeners = useRef(new Set<ServerMessageListener>());
  const roomRef = useRef(room);
  useEffect(() => {
    roomRef.current = room;
  });
  const roomTabs = useCallback(() => roomTabIds(roomRef.current), []);

  const subscribe = useCallback((listener: ServerMessageListener) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  const postEdit = useCallback(
    (message: EditMessage): Promise<Response | null> =>
      fetch(`${base}/edit`, {
        method: 'POST',
        body: JSON.stringify(message),
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin'
      }).catch(() => null),
    [base]
  );

  useEffect(() => {
    let source: EventSource | null = null;
    let focus: string | null = fieldPath(document.activeElement);
    let idle = false;
    let lastInputAt = Date.now();
    let overField = false;
    let hiddenTimer: ReturnType<typeof setTimeout> | null = null;
    let reopenTimer: ReturnType<typeof setTimeout> | null = null;
    let reopenDelay = FIRST_REOPEN_MS;

    const post = (message: ClientMessage) => {
      fetch(base, {
        method: 'POST',
        body: JSON.stringify(message),
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        keepalive: true
      }).catch(() => undefined);
    };

    const sendState = (type: 'hello' | 'state') =>
      post({ type, tab, state: { focus, idle } });

    const pointerThrottle = createThrottle<Pointer | null>((pointer) =>
      post({ type: 'pointer', tab, pointer })
    );

    const leave = () => {
      pointerThrottle.cancel();
      post({ type: 'leave', tab });
    };

    const open = () => {
      if (source) return;
      if (reopenTimer) {
        clearTimeout(reopenTimer);
        reopenTimer = null;
      }
      const next = new EventSource(`${base}/events`);
      source = next;

      next.addEventListener('ready', (event) => {
        try {
          const data = JSON.parse((event as MessageEvent<string>).data) as {
            self?: unknown;
          };
          const parsed = peerSchema.safeParse(data.self);
          if (!parsed.success) return;
          setSelf(parsed.data);
          setConnected(true);
          reopenDelay = FIRST_REOPEN_MS;
          sendState('hello');
        } catch {
          // A malformed ready event leaves presence off
        }
      });

      next.onmessage = (event: MessageEvent<string>) => {
        let json: unknown;
        try {
          json = JSON.parse(event.data);
        } catch {
          return;
        }
        const message = parseServerMessage(json);
        if (!message) return;
        setRoom((prev) => applyMessage(prev, message, Date.now()));
        if (!isPresenceType(message.type)) {
          for (const listener of listeners.current) listener(message);
        }
        // Tell a late joiner who is here
        if (message.type === 'hello' && message.tab !== tab) {
          sendState('state');
        }
      };

      next.onerror = () => {
        setConnected(false);
        // A failed response (a deploy's 502, a refusal) closes the stream for
        // good, so it is opened again with backoff; a dropped one retries itself
        if (next.readyState === EventSource.CLOSED && source === next) {
          source = null;
          reopenTimer = setTimeout(() => {
            reopenTimer = null;
            if (document.visibilityState !== 'hidden') open();
          }, reopenDelay);
          reopenDelay = Math.min(reopenDelay * 2, MAX_REOPEN_MS);
        }
      };
    };

    const close = () => {
      if (!source) return;
      leave();
      source.close();
      source = null;
      setConnected(false);
      setRoom(emptyRoom());
    };

    const markInput = () => {
      lastInputAt = Date.now();
      if (idle) {
        idle = false;
        if (source) sendState('state');
      }
    };

    const onFocus = (event: FocusEvent) => {
      const next = fieldPath(
        event.type === 'focusin' ? event.target : event.relatedTarget
      );
      if (next === focus) return;
      focus = next;
      if (source) sendState('state');
    };

    const onPointerMove = (event: PointerEvent) => {
      markInput();
      if (!source) return;
      const path = fieldPath(event.target);
      const box = boxForElement(
        event.target instanceof Element ? event.target : null
      );
      if (path && box) {
        overField = true;
        pointerThrottle.push({
          path,
          ...relativePoint(
            box.getBoundingClientRect(),
            event.clientX,
            event.clientY
          )
        });
      } else if (overField) {
        overField = false;
        pointerThrottle.push(null);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenTimer ??= setTimeout(close, HIDDEN_CLOSE_MS);
        return;
      }
      if (hiddenTimer) {
        clearTimeout(hiddenTimer);
        hiddenTimer = null;
      }
      open();
    };

    const onPageHide = () => {
      const json = JSON.stringify({
        type: 'leave',
        tab
      } satisfies ClientMessage);
      navigator.sendBeacon?.(
        base,
        new Blob([json], { type: 'application/json' })
      );
      source?.close();
      source = null;
    };

    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) open();
    };

    const inputEvents = ['keydown', 'wheel', 'touchstart'] as const;
    for (const name of inputEvents) {
      document.addEventListener(name, markInput, { passive: true });
    }
    document.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);

    const heartbeat = setInterval(() => {
      idle = isIdle(lastInputAt, Date.now());
      if (source) sendState('state');
    }, HEARTBEAT_MS);

    const sweep = setInterval(() => {
      setRoom((prev) => expire(prev, Date.now()));
    }, 1000);

    if (document.visibilityState !== 'hidden') open();
    else onVisibility();

    return () => {
      for (const name of inputEvents) {
        document.removeEventListener(name, markInput);
      }
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      clearInterval(heartbeat);
      clearInterval(sweep);
      if (hiddenTimer) clearTimeout(hiddenTimer);
      if (reopenTimer) clearTimeout(reopenTimer);
      if (source) {
        leave();
        source.close();
        source = null;
      }
      pointerThrottle.cancel();
      setSelf(null);
      setConnected(false);
      setRoom(emptyRoom());
    };
  }, [base, tab]);

  const peers = useMemo(
    () => (self ? peerViews(room, self.id) : []),
    [room, self]
  );
  const otherTabs = useMemo(() => otherTabCount(room, tab), [room, tab]);

  return {
    self,
    selfId: self?.id ?? null,
    peers,
    connected,
    tab,
    otherTabs,
    roomTabs,
    postEdit,
    subscribe
  };
};
