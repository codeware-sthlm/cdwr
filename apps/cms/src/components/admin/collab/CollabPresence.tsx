'use client';

import type { PeerView } from '@codeware/app-cms/util/collab';
import { customT } from '@codeware/app-cms/util/i18n';
import {
  Avatar,
  AvatarFallback,
  AvatarGroup,
  AvatarGroupCount
} from '@codeware/shared/ui/shadcn/components/avatar';
import { useDocumentInfo, useTranslation } from '@payloadcms/ui';
import React, { useCallback, useState } from 'react';

import { CollabOverlay } from './CollabOverlay';
import { type EditBadges, createEditBadges } from './edit-badges';
import { type Collab, useCollab } from './use-collab';
import { useCollabEdits } from './use-collab-edits';

/** Avatars shown before the rest are counted. */
const MAX_AVATARS = 5;

const initials = (name: string): string => {
  const parts = name
    .replace(/@.*$/, '')
    .split(/[\s._-]+/)
    .filter(Boolean);
  const letters = parts
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join('');
  return (letters || '?').toUpperCase();
};

/** Its own component, as it re-renders on every form change. */
const CollabEdits: React.FC<{ collab: Collab; badges: EditBadges }> = ({
  collab,
  badges
}) => {
  useCollabEdits({ ...collab, badges });
  return null;
};

const Presence: React.FC<{ collection: string; id: string }> = ({
  collection,
  id
}) => {
  const { t } = useTranslation();
  const collab = useCollab(collection, id);
  const { peers } = collab;
  const [badges] = useState(createEditBadges);
  const [followedId, setFollowedId] = useState<string | null>(null);
  const stopFollow = useCallback(() => setFollowedId(null), []);

  const shown: PeerView[] = peers.slice(0, MAX_AVATARS);
  const more = peers.length - shown.length;
  // Following ends with the peer leaving, and doesn't resume when they return
  const followed = peers.some((view) => view.peer.id === followedId)
    ? followedId
    : null;
  if (followedId !== null && followed === null) {
    setFollowedId(null);
  }

  return (
    <>
      {peers.length > 0 ? (
        <div
          className="codeware-admin twp flex items-center"
          role="group"
          aria-label={customT(t)('collab:present')}
        >
          <AvatarGroup>
            {shown.map((view) => {
              const active = view.peer.id === followed;
              const label = customT(t)(
                active ? 'collab:stopFollow' : 'collab:follow',
                { name: view.peer.name }
              );
              return (
                <button
                  key={view.peer.id}
                  type="button"
                  aria-pressed={active}
                  aria-label={label}
                  title={
                    view.idle
                      ? `${view.peer.name} (${customT(t)('collab:idle')})`
                      : view.peer.name
                  }
                  className="relative cursor-pointer rounded-full transition-transform aria-pressed:z-10 aria-pressed:scale-110 aria-pressed:ring-2 aria-pressed:ring-foreground aria-pressed:ring-offset-2 aria-pressed:ring-offset-background"
                  onClick={() => setFollowedId(active ? null : view.peer.id)}
                >
                  <Avatar
                    size="sm"
                    className={view.idle ? 'opacity-50' : undefined}
                    style={{ boxShadow: `0 0 0 2px ${view.peer.color}` }}
                  >
                    <AvatarFallback className="text-[10px]">
                      {initials(view.peer.name)}
                    </AvatarFallback>
                  </Avatar>
                </button>
              );
            })}
            {more > 0 ? (
              <AvatarGroupCount className="size-6 text-xs">
                +{more}
              </AvatarGroupCount>
            ) : null}
          </AvatarGroup>
        </div>
      ) : null}
      <CollabEdits collab={collab} badges={badges} />
      <CollabOverlay
        peers={peers}
        badges={badges}
        followedId={followed}
        onStopFollow={stopFollow}
      />
    </>
  );
};

/**
 * Shows who else has this document open, with their focus and pointer on the
 * form. Mounted in the edit view's document controls, and nothing on a
 * document that is not saved yet.
 */
export const CollabPresence: React.FC = () => {
  const { id, collectionSlug } = useDocumentInfo();
  if (!id || !collectionSlug) return null;
  return (
    <Presence
      key={`${collectionSlug}:${id}`}
      collection={collectionSlug}
      id={String(id)}
    />
  );
};

export default CollabPresence;
