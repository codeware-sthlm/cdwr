import { getPage, getPageData } from '@codeware/app-cms/data-access';
import { docMeta, sitePath } from '@codeware/shared/util/payload-utils';
import type { Metadata } from 'next';
import { draftMode } from 'next/headers';
import { notFound } from 'next/navigation';

import { payloadRuntime } from '../../../../security/payload-runtime';
import { documentMetadata } from '../../../../utils/page-metadata';
import { localeAlternates } from '../../../../utils/site-locale';

import { PagePreview } from './page-preview.client';

interface Props {
  params: Promise<{
    slug: string[];
  }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const { isEnabled: draft } = await draftMode();
  const runtime = await payloadRuntime({ asVisitor: true });
  const page = await getPage(runtime, slug.join('/'), { draft, depth: 1 });

  return page
    ? documentMetadata(docMeta({ collection: 'pages', doc: page }), {
        siteName: runtime.tenantConfig?.appName,
        origin: runtime.payload.config.serverURL,
        locale: runtime.tenantConfig?.locale,
        ...localeAlternates(
          sitePath('pages', page, runtime.tenantConfig?.landingPage.id),
          runtime.tenantConfig
        )
      })
    : {};
}

export default async function Page({ params }: Props) {
  const { slug } = await params;
  const slugString = slug.join('/');

  const { isEnabled: draft } = await draftMode();
  const runtime = await payloadRuntime({ asVisitor: true });
  const data = await getPageData(runtime, slugString, { draft });

  if (!data) {
    notFound();
  }

  return (
    <PagePreview page={data.page} blocksData={data.blocksData} live={draft} />
  );
}
