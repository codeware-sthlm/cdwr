import {
  DocsSignIn,
  RenderDocsLanding
} from '@codeware/shared/ui/cms-renderer';
import { buildDocsTree } from '@codeware/shared/util/docs/navigation';
import type { Metadata } from 'next';
import { draftMode } from 'next/headers';
import { notFound } from 'next/navigation';

import { payloadRuntime } from '../../../security/payload-runtime';
import {
  MEMBER_LOGIN_CODE_STEP,
  MEMBER_LOGIN_PATH
} from '../../../utils/member-login';
import { documentMetadata } from '../../../utils/page-metadata';

import { loadDocsIndex, loadDocsSignIn } from './docs-index';

/** The most docs listed as recently updated */
const RECENT_DOCS = 5;

export async function generateMetadata(): Promise<Metadata> {
  const { isEnabled: draft } = await draftMode();
  const runtime = await payloadRuntime({ asVisitor: true });

  // Docs are not localized, so the landing page has one address too
  const metadata = documentMetadata(
    { name: 'Docs' },
    {
      siteName: runtime.tenantConfig?.appName,
      origin: runtime.payload.config.serverURL,
      locale: runtime.tenantConfig?.locale,
      path: '/docs'
    }
  );

  // A sign-in prompt has nothing to offer a search engine
  return (await loadDocsSignIn(draft))
    ? { ...metadata, robots: { index: false, follow: false } }
    : metadata;
}

/**
 * `/docs` lists the sections of the docs the visitor may read, and the docs
 * changed last.
 *
 * A visitor who can read none is asked to sign in when that would help, and
 * gets the 404 otherwise.
 */
export default async function DocsIndex() {
  const { isEnabled: draft } = await draftMode();
  const index = await loadDocsIndex(draft);

  if (index.length === 0) {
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

  const recent = [...index]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, RECENT_DOCS);

  return <RenderDocsLanding tree={buildDocsTree(index)} recent={recent} />;
}
