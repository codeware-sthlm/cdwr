import { getDocsIndex } from '@codeware/app-cms/data-access';
import { RenderDocsLayout } from '@codeware/shared/ui/cms-renderer';
import { buildDocsTree } from '@codeware/shared/util/docs/navigation';
import { draftMode } from 'next/headers';

import { DemoBanner } from '../../../components/demo-banner';
import { demoBannerProps } from '../../../components/demo-banner-copy';
import { payloadRuntime } from '../../../security/payload-runtime';

import { DocsSearch } from './docs-search.client';

/**
 * The docs' own chrome in place of the site's: a sidebar of the docs tree the
 * visitor may read, and a docs header.
 *
 * Read as the visitor, so a members doc is not listed for someone who is not
 * signed in.
 */
export default async function DocsLayout({
  children
}: {
  children: React.ReactNode;
}) {
  const { isEnabled: draft } = await draftMode();
  const runtime = await payloadRuntime({ asVisitor: true });
  const index = await getDocsIndex(runtime, { draft });
  const demo = demoBannerProps(runtime.tenantConfig);

  return (
    <RenderDocsLayout
      banner={demo && <DemoBanner {...demo} />}
      tree={buildDocsTree(index)}
      renderSearch={(variant) => <DocsSearch variant={variant} />}
    >
      {children}
    </RenderDocsLayout>
  );
}
