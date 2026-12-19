import { RenderDocsLayout } from '@codeware/shared/ui/cms-renderer';
import {
  buildDocsTree,
  docsSections
} from '@codeware/shared/util/docs/navigation';
import { draftMode } from 'next/headers';

import { DemoBanner } from '../../../components/demo-banner';
import { demoBannerProps } from '../../../components/demo-banner-copy';
import { payloadRuntime } from '../../../security/payload-runtime';

import { loadDocsIndex } from './docs-index';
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
  const index = await loadDocsIndex(draft);
  const demo = demoBannerProps(runtime.tenantConfig);
  const tree = buildDocsTree(index);
  const sections = docsSections(tree);

  return (
    <RenderDocsLayout
      banner={demo && <DemoBanner {...demo} />}
      tree={tree}
      search={{
        field: <DocsSearch variant="field" sections={sections} />,
        icon: <DocsSearch variant="icon" sections={sections} />
      }}
    >
      {children}
    </RenderDocsLayout>
  );
}
