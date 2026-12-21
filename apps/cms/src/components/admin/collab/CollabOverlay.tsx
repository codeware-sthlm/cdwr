'use client';

import type { PeerView } from '@codeware/app-cms/util/collab';
import { customT } from '@codeware/app-cms/util/i18n';
import { useTranslation } from '@payloadcms/ui';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { EditBadges } from './edit-badges';
import { fieldBox } from './field-dom';

type Mark = {
  id: string;
  name: string;
  color: string;
  idle: boolean;
  /** The peer is editing the field they have focused. */
  editing: boolean;
  ring: { left: number; top: number; width: number; height: number } | null;
  pointer: { left: number; top: number } | null;
};

const SCROLL_KEYS = new Set([
  'PageUp',
  'PageDown',
  'Home',
  'End',
  'ArrowUp',
  'ArrowDown',
  ' '
]);

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

const measure = (peers: PeerView[], badges: EditBadges): Mark[] => {
  const now = Date.now();
  return peers.flatMap((view) => {
    const focusBox = view.focus ? fieldBox(view.focus) : null;
    const focusRect = focusBox?.getBoundingClientRect();
    const pointerBox = view.pointer ? fieldBox(view.pointer.path) : null;
    const pointerRect = pointerBox?.getBoundingClientRect();
    const ring =
      focusRect && focusRect.width > 0
        ? {
            left: Math.round(focusRect.left),
            top: Math.round(focusRect.top),
            width: Math.round(focusRect.width),
            height: Math.round(focusRect.height)
          }
        : null;
    const pointer =
      view.pointer && pointerRect && pointerRect.width > 0
        ? {
            left: Math.round(
              pointerRect.left + view.pointer.x * pointerRect.width
            ),
            top: Math.round(
              pointerRect.top + view.pointer.y * pointerRect.height
            )
          }
        : null;
    return ring || pointer
      ? [
          {
            id: view.peer.id,
            name: view.peer.name,
            color: view.peer.color,
            idle: view.idle,
            editing: ring
              ? badges.isEditing(view.peer.id, view.focus, now)
              : false,
            ring,
            pointer
          }
        ]
      : [];
  });
};

/**
 * Draws the other editors' focus rings and pointers over the form, and in
 * follow mode scrolls to where the followed editor is until the viewer scrolls
 * on their own. A ring says who is editing while the peer's last edit of that
 * field is recent.
 */
export const CollabOverlay: React.FC<{
  peers: PeerView[];
  badges: EditBadges;
  followedId: string | null;
  onStopFollow: () => void;
}> = ({ peers, badges, followedId, onStopFollow }) => {
  const { t } = useTranslation();
  const [marks, setMarks] = useState<Mark[]>([]);
  const peersRef = useRef(peers);
  useEffect(() => {
    peersRef.current = peers;
  });
  const hasPeers = peers.length > 0;

  // One frame loop, only while someone else is here. Fields move with the
  // scroll and layout, so positions are measured per frame and kept in state
  // only when they changed.
  useEffect(() => {
    if (!hasPeers) return;
    let frame = 0;
    let last = '';
    const tick = () => {
      const next = measure(peersRef.current, badges);
      const key = JSON.stringify(next);
      if (key !== last) {
        last = key;
        setMarks(next);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [hasPeers, badges]);

  const followed = followedId
    ? peers.find((view) => view.peer.id === followedId)
    : undefined;
  const followedFocus = followed?.focus ?? null;
  const followedPointerPath = followed?.pointer?.path ?? null;
  const seen = useRef<{
    id: string | null;
    focus: string | null;
    pointer: string | null;
  }>({
    id: null,
    focus: null,
    pointer: null
  });

  // Scroll to the field the followed editor moved to
  useEffect(() => {
    if (!followedId) {
      seen.current = { id: null, focus: null, pointer: null };
      return;
    }
    const before = seen.current;
    const fresh = before.id !== followedId;
    const path =
      followedFocus !== before.focus || fresh
        ? (followedFocus ?? followedPointerPath)
        : followedPointerPath !== before.pointer
          ? followedPointerPath
          : null;
    seen.current = {
      id: followedId,
      focus: followedFocus,
      pointer: followedPointerPath
    };
    if (path)
      fieldBox(path)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [followedId, followedFocus, followedPointerPath]);

  // The viewer taking over the scroll ends follow mode
  useEffect(() => {
    if (!followedId) return;
    const stop = () => onStopFollow();
    const onKey = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key) && !isTyping(event.target)) stop();
    };
    window.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('touchmove', stop, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('wheel', stop);
      window.removeEventListener('touchmove', stop);
      window.removeEventListener('keydown', onKey);
    };
  }, [followedId, onStopFollow]);

  if (typeof document === 'undefined' || !hasPeers || marks.length === 0) {
    return null;
  }

  return createPortal(
    <div
      aria-hidden="true"
      className="codeware-admin twp pointer-events-none fixed inset-0 z-30 overflow-hidden"
    >
      {marks.map((mark) => (
        <div key={mark.id} className={mark.idle ? 'opacity-50' : undefined}>
          {mark.ring ? (
            <div
              className="absolute rounded-md border-2"
              style={{
                left: mark.ring.left,
                top: mark.ring.top,
                width: mark.ring.width,
                height: mark.ring.height,
                borderColor: mark.color
              }}
            >
              <span
                className="absolute -top-5 left-0 rounded-t px-1.5 text-xs leading-5 whitespace-nowrap text-white"
                style={{ backgroundColor: mark.color }}
              >
                {mark.editing
                  ? customT(t)('collab:editing', { name: mark.name })
                  : mark.name}
              </span>
            </div>
          ) : null}
          {mark.pointer ? (
            <div
              className="absolute"
              style={{ left: mark.pointer.left, top: mark.pointer.top }}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill={mark.color}
                stroke="white"
                strokeWidth="1"
              >
                <path d="M1 1l5.5 14 2-5.5L14 7.5z" />
              </svg>
              <span
                className="absolute top-4 left-3 rounded px-1.5 text-xs leading-5 whitespace-nowrap text-white"
                style={{ backgroundColor: mark.color }}
              >
                {mark.name}
              </span>
            </div>
          ) : null}
        </div>
      ))}
    </div>,
    document.body
  );
};
