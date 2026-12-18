import { getDocsIndex } from '@codeware/app-cms/data-access';
import { buildDocsTree, docsUrl } from '@codeware/shared/util/docs/navigation';
import { draftMode } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

import { payloadRuntime } from '../../../security/payload-runtime';

/** `/docs` opens the first doc of the tree the visitor may read */
export default async function DocsIndex() {
  const { isEnabled: draft } = await draftMode();
  const runtime = await payloadRuntime({ asVisitor: true });
  const [first] = buildDocsTree(await getDocsIndex(runtime, { draft }));

  if (!first) {
    notFound();
  }

  redirect(docsUrl(first.path));
}
