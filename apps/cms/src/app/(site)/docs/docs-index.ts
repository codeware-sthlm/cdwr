import { getDocsIndex, hasMembersContent } from '@codeware/app-cms/data-access';
import { headers } from 'next/headers';
import { cache } from 'react';

import { payloadRuntime } from '../../../security/payload-runtime';
import { docsSignInState } from '../../../utils/docs-sign-in';

/**
 * The docs the visitor may read, read once per request: the docs layout and
 * its page both need them
 */
export const loadDocsIndex = cache(async (draft: boolean) =>
  getDocsIndex(await payloadRuntime({ asVisitor: true }), { draft })
);

/**
 * What to ask a visitor who can read no docs, or `null`: a 404 for a visitor
 * who can read none, the page itself for one who can read some.
 *
 * Reads the raw session: the visitor's runtime drops a session that owes the
 * code to the tenant key, which would read as signed out.
 *
 * Counts only published members docs outside draft mode, since a member who
 * signs in reads no drafts.
 */
export const loadDocsSignIn = cache(async (draft: boolean) => {
  const index = await loadDocsIndex(draft);
  const runtime = await payloadRuntime({ asVisitor: true });
  const tenantId = runtime.tenantConfig?.tenant.id;

  if (index.length > 0 || tenantId === undefined) {
    return null;
  }

  const [{ user }, hasMembersDocs] = await Promise.all([
    runtime.payload.auth({ headers: await headers() }),
    hasMembersContent(runtime, { collections: ['docs'], published: !draft })
  ]);

  return docsSignInState(user, tenantId, hasMembersDocs);
});
