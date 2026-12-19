import { getDoc } from '@codeware/app-cms/data-access';
import { buildDocsTree, docsUrl } from '@codeware/shared/util/docs/navigation';
import type { Metadata } from 'next';
import { draftMode } from 'next/headers';
import { notFound } from 'next/navigation';

import { payloadRuntime } from '../../../../security/payload-runtime';
import { documentMetadata } from '../../../../utils/page-metadata';
import { loadDocsIndex } from '../docs-index';

import { DocPreview } from './doc-preview.client';

interface Props {
  params: Promise<{
    path: string[];
  }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { path } = await params;
  const { isEnabled: draft } = await draftMode();
  const runtime = await payloadRuntime({ asVisitor: true });
  const doc = await getDoc(runtime, path.join('/'), { draft, depth: 0 });

  // Docs are not localized, so a doc has one address and no alternates
  return doc
    ? documentMetadata(
        { name: doc.title },
        {
          siteName: runtime.tenantConfig?.appName,
          origin: runtime.payload.config.serverURL,
          kind: 'article',
          locale: runtime.tenantConfig?.locale,
          path: docsUrl(doc.path)
        }
      )
    : {};
}

/**
 * A doc with the docs tree beside it.
 *
 * The doc and the tree are read as the visitor, so a members doc is neither
 * served nor listed for someone who is not signed in.
 */
export default async function Doc({ params }: Props) {
  const { path } = await params;

  const { isEnabled: draft } = await draftMode();
  const runtime = await payloadRuntime({ asVisitor: true });
  const [doc, index] = await Promise.all([
    getDoc(runtime, path.join('/'), { draft }),
    loadDocsIndex(draft)
  ]);

  if (!doc) {
    notFound();
  }

  return <DocPreview doc={doc} tree={buildDocsTree(index)} live={draft} />;
}
