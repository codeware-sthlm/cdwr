import type { Site } from '@codeware/app-headless/data-access';
import { docHead } from '@codeware/app-headless/util/seo';
import { RenderDoc, RenderLandingPage } from '@codeware/shared/ui/cms-renderer';
import type { DocData } from '@codeware/shared/util/payload-utils';
import { RefreshRouteOnSave } from '@payloadcms/live-preview-react';
import {
  createFileRoute,
  getRouteApi,
  notFound,
  useRouter
} from '@tanstack/react-router';
import { useCallback } from 'react';

import { loadDoc } from '../server/load-doc';

/** Pages, posts and tours: the path says which, the cms says whether it exists */
export const Route = createFileRoute('/$')({
  loaderDeps: ({ search }) => {
    // No search schema: the param is whatever the url carries
    const { preview } = search as { preview?: unknown };
    return { preview: typeof preview === 'string' && preview !== '' };
  },
  loader: async ({ params, parentMatchPromise, deps }) => {
    const root = (await parentMatchPromise).loaderData;
    const result = await loadDoc({
      data: {
        splat: params._splat ?? '',
        locale: root?.ok ? root.site.locale : 'en',
        preview: deps.preview
      }
    });
    if (result.ok && !result.docJson) {
      // Answers 404 on the server render, and renders the not-found component
      throw notFound();
    }
    return result;
  },
  head: ({ loaderData, matches }) =>
    docHead(matches[0]?.loaderData as Site | undefined, {
      doc:
        loaderData?.ok && loaderData.docJson
          ? (JSON.parse(loaderData.docJson) as DocData)
          : null
    }),
  component: Doc
});

const rootRoute = getRouteApi('__root__');

function Doc() {
  const data = Route.useLoaderData();
  const root = rootRoute.useLoaderData();
  const router = useRouter();
  // Stable, as the refresh effect of `RefreshRouteOnSave` depends on it
  const refresh = useCallback(() => void router.invalidate(), [router]);

  if (!data.ok) {
    return (
      <main className="flex min-h-screen w-full items-center justify-center p-8">
        <p role="alert">{data.message}</p>
      </main>
    );
  }

  const doc: DocData = JSON.parse(data.docJson as string);

  // The draft of the landing page is shown as the landing page is
  const landing =
    data.preview &&
    root?.ok &&
    doc.collection === 'pages' &&
    String(doc.doc.id) === String(root.site.landingPageId)
      ? { doc, locale: root.site.locale }
      : null;

  return (
    <>
      {data.preview && (
        <RefreshRouteOnSave refresh={refresh} serverURL={data.preview.origin} />
      )}
      {landing ? (
        <RenderLandingPage
          landingPage={landing.doc.doc}
          locale={landing.locale}
          blocksData={landing.doc.blocksData}
        />
      ) : (
        <RenderDoc {...doc} />
      )}
    </>
  );
}
