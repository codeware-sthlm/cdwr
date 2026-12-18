'use client';

import type { DocsIndexEntry } from '@codeware/app-cms/data-access';
import { RenderDocsPage } from '@codeware/shared/ui/cms-renderer';
import type { DocsTreeNode } from '@codeware/shared/util/docs/navigation';
import type { Doc } from '@codeware/shared/util/payload-types';

import { LivePreview } from '../../../../components/LivePreview.client';

import { DocsSearch } from './docs-search.client';

type Props = {
  doc: Doc;
  tree: Array<DocsTreeNode<DocsIndexEntry>>;
  live: boolean;
};

export function DocPreview({ doc, tree, live }: Props) {
  return (
    <LivePreview initialData={doc} enabled={live}>
      {(data) => (
        <RenderDocsPage doc={data} tree={tree} search={<DocsSearch />} />
      )}
    </LivePreview>
  );
}
