import {
  getPost,
  getPostsListings,
  postsListingPath
} from '@codeware/app-cms/data-access';
import { docMeta, sitePath } from '@codeware/shared/util/payload-utils';
import type { Metadata } from 'next';
import { draftMode } from 'next/headers';
import { notFound } from 'next/navigation';

import { payloadRuntime } from '../../../../../security/payload-runtime';
import { documentMetadata } from '../../../../../utils/page-metadata';
import { localeAlternates } from '../../../../../utils/site-locale';

import { PostPreview } from './post-preview.client';

interface Props {
  params: Promise<{
    slug: string[];
  }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const { isEnabled: draft } = await draftMode();
  const runtime = await payloadRuntime({ asVisitor: true });
  const post = await getPost(runtime, slug.join('/'), { draft });

  return post
    ? documentMetadata(docMeta({ collection: 'posts', doc: post }), {
        siteName: runtime.tenantConfig?.appName,
        origin: runtime.payload.config.serverURL,
        kind: 'article',
        locale: runtime.tenantConfig?.locale,
        ...localeAlternates(sitePath('posts', post), runtime.tenantConfig)
      })
    : {};
}

export default async function Post({ params }: Props) {
  const { slug } = await params;
  const slugString = slug.join('/');

  const { isEnabled: draft } = await draftMode();
  const runtime = await payloadRuntime({ asVisitor: true });
  const [post, listings] = await Promise.all([
    getPost(runtime, slugString, { draft }),
    getPostsListings(runtime)
  ]);

  if (!post) {
    notFound();
  }

  return (
    <PostPreview
      post={post}
      listingPath={postsListingPath(listings, post)}
      live={draft}
    />
  );
}
