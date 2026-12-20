import { getDoc } from '@codeware/app-cms/data-access';
import { DocsSignIn } from '@codeware/shared/ui/cms-renderer';
import { buildDocsTree, docsUrl } from '@codeware/shared/util/docs/navigation';
import type { Metadata } from 'next';
import { draftMode } from 'next/headers';
import { notFound } from 'next/navigation';

import { payloadRuntime } from '../../../../security/payload-runtime';
import {
  MEMBER_LOGIN_CODE_STEP,
  MEMBER_LOGIN_PATH
} from '../../../../utils/member-login';
import { documentMetadata } from '../../../../utils/page-metadata';
import { loadDocsIndex, loadDocsSignIn } from '../docs-index';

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

  if (!doc) {
    // A sign-in prompt has nothing to offer a search engine
    return (await loadDocsSignIn(draft))
      ? { robots: { index: false, follow: false } }
      : {};
  }

  // Docs are not localized, so a doc has one address and no alternates
  return documentMetadata(
    { name: doc.title },
    {
      siteName: runtime.tenantConfig?.appName,
      origin: runtime.payload.config.serverURL,
      kind: 'article',
      locale: runtime.tenantConfig?.locale,
      path: docsUrl(doc.path)
    }
  );
}

/**
 * A doc with the docs tree beside it.
 *
 * The doc and the tree are read as the visitor, so a members doc is neither
 * served nor listed for someone who is not signed in.
 *
 * A visitor who can read no docs at all is asked to sign in when that would
 * help. One who can read some gets the 404 for a doc they can't read, so the
 * page never tells which addresses are members docs.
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
    const signIn = await loadDocsSignIn(draft);
    if (!signIn) {
      notFound();
    }
    return (
      <DocsSignIn
        state={signIn}
        loginPath={MEMBER_LOGIN_PATH}
        codeStep={MEMBER_LOGIN_CODE_STEP}
      />
    );
  }

  return <DocPreview doc={doc} tree={buildDocsTree(index)} live={draft} />;
}
