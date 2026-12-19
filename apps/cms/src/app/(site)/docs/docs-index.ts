import { getDocsIndex } from '@codeware/app-cms/data-access';
import { cache } from 'react';

import { payloadRuntime } from '../../../security/payload-runtime';

/**
 * The docs the visitor may read, read once per request: the docs layout and
 * its page both need them
 */
export const loadDocsIndex = cache(async (draft: boolean) =>
  getDocsIndex(await payloadRuntime({ asVisitor: true }), { draft })
);
