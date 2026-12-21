import { EDIT_BADGE_MS, isUnder } from '@codeware/app-cms/util/collab';

/**
 * When each peer last edited each field here, by local field path. The edit
 * sync records into it and the overlay asks it.
 */
export const createEditBadges = () => {
  const edits = new Map<string, Map<string, number>>();

  return {
    record(peerId: string, localPath: string, at: number) {
      const paths = edits.get(peerId) ?? new Map<string, number>();
      for (const [path, time] of paths) {
        if (at - time > EDIT_BADGE_MS) paths.delete(path);
      }
      paths.set(localPath, at);
      edits.set(peerId, paths);
    },

    /** True when the peer edited the focused field within the badge window. */
    isEditing(peerId: string, focus: string | null, now: number): boolean {
      if (focus === null) return false;
      for (const [path, time] of edits.get(peerId) ?? []) {
        if (now - time <= EDIT_BADGE_MS && isUnder(path, focus)) return true;
      }
      return false;
    }
  };
};

export type EditBadges = ReturnType<typeof createEditBadges>;
