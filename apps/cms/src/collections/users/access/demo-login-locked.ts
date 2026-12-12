import type { User } from '@codeware/shared/util/payload-types';
import { isShowcaseDemoEmail } from '@codeware/shared/util/pure';
import type { FieldAccess } from 'payload';

/**
 * Field update access that keeps a showcase's demo login's profile as it is.
 * Payload renders the field read-only for everyone, system users included;
 * only the platform's nightly renewal (`showcaseDemo` in the context) changes
 * it, and it writes with `overrideAccess` anyway.
 */
export const demoLoginLocked: FieldAccess<User> = ({ doc, req }) =>
  !isShowcaseDemoEmail(doc?.email) || !!req.context?.['showcaseDemo'];
