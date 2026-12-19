import { getTour } from '@codeware/app-cms/data-access';
import { docMeta, sitePath } from '@codeware/shared/util/payload-utils';
import type { Metadata } from 'next';
import { draftMode } from 'next/headers';
import { notFound } from 'next/navigation';

import { payloadRuntime } from '../../../../../security/payload-runtime';
import { documentMetadata } from '../../../../../utils/page-metadata';
import { localeAlternates } from '../../../../../utils/site-locale';

import { TourPreview } from './tour-preview.client';

interface Props {
  params: Promise<{
    slug: string[];
  }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const { isEnabled: draft } = await draftMode();
  const runtime = await payloadRuntime({ asVisitor: true });
  const tour = await getTour(runtime, slug.join('/'), { draft });

  return tour
    ? documentMetadata(docMeta({ collection: 'tours', doc: tour }), {
        siteName: runtime.tenantConfig?.appName,
        origin: runtime.payload.config.serverURL,
        locale: runtime.tenantConfig?.locale,
        ...localeAlternates(sitePath('tours', tour), runtime.tenantConfig)
      })
    : {};
}

export default async function Tour({ params }: Props) {
  const { slug } = await params;
  const slugString = slug.join('/');

  const { isEnabled: draft } = await draftMode();
  const runtime = await payloadRuntime({ asVisitor: true });
  const tour = await getTour(runtime, slugString, { draft });

  if (!tour) {
    notFound();
  }

  return <TourPreview tour={tour} live={draft} />;
}
