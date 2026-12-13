import { hasRole } from '@codeware/app-cms/util/misc';
import type { UserAny } from '@codeware/shared/util/payload-types';

/**
 * Whether the Auth block's Verified checkbox is hidden from the signed-in
 * user: everyone but a system user, who alone may change it.
 *
 * Mirrors `_verified`'s `update: systemUserAccess` in users.collection.ts and
 * must change with it; the helper lives in a held lib, so it is not shared.
 */
export const hidesVerified = (user: UserAny | null | undefined) =>
  !hasRole(user ?? null, 'system-user');
