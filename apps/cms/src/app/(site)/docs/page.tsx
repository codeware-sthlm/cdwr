import { getDocsIndex } from '@codeware/app-cms/data-access';
import { buildDocsTree, docsUrl } from '@codeware/shared/util/docs/navigation';
import { localizePath } from '@codeware/shared/util/i18n';
import { draftMode } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

import { payloadRuntime } from '../../../security/payload-runtime';

/**
 * `/docs` opens the first doc of the tree the visitor may read, in the
 * language the visitor came in with
 */
export default async function DocsIndex() {
  const { isEnabled: draft } = await draftMode();
  const runtime = await payloadRuntime({ asVisitor: true });
  const [first] = buildDocsTree(await getDocsIndex(runtime, { draft }));

  if (!first) {
    notFound();
  }

  const config = runtime.tenantConfig;
  const path = docsUrl(first.path);
  redirect(
    config ? localizePath(path, config.locale, config.defaultLocale) : path
  );
}
