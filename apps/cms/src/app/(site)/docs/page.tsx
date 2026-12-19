import { getDocsIndex } from '@codeware/app-cms/data-access';
import { RenderDocsLanding } from '@codeware/shared/ui/cms-renderer';
import { buildDocsTree } from '@codeware/shared/util/docs/navigation';
import type { Metadata } from 'next';
import { draftMode } from 'next/headers';
import { notFound } from 'next/navigation';

import { payloadRuntime } from '../../../security/payload-runtime';
import { documentMetadata } from '../../../utils/page-metadata';

/** The most docs listed as recently updated */
const RECENT_DOCS = 5;

export async function generateMetadata(): Promise<Metadata> {
  const runtime = await payloadRuntime({ asVisitor: true });

  // Docs are not localized, so the landing page has one address too
  return documentMetadata(
    { name: 'Docs' },
    {
      siteName: runtime.tenantConfig?.appName,
      origin: runtime.payload.config.serverURL,
      locale: runtime.tenantConfig?.locale,
      path: '/docs'
    }
  );
}

/**
 * `/docs` lists the sections of the docs the visitor may read, and the docs
 * changed last.
 */
export default async function DocsIndex() {
  const { isEnabled: draft } = await draftMode();
  const runtime = await payloadRuntime({ asVisitor: true });
  const index = await getDocsIndex(runtime, { draft });

  if (index.length === 0) {
    notFound();
  }

  const recent = [...index]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, RECENT_DOCS);

  return <RenderDocsLanding tree={buildDocsTree(index)} recent={recent} />;
}
