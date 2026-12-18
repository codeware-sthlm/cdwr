import {
  DOCS_SEARCH_MAX_LENGTH,
  searchDocs
} from '@codeware/app-cms/data-access';
import { SITE_GATE_COOKIE } from '@codeware/shared/util/site-gate';
import { NextRequest, NextResponse } from 'next/server';

import { payloadRuntime } from '../../../security/payload-runtime';
import { errorKind } from '../../../utils/error-kind';
import { passesSiteGate } from '../../../utils/site-gated';

const noStore = { 'Cache-Control': 'no-store' };

/**
 * Search the docs of the site, for the docs pages' search dialog.
 *
 * Reads as the visitor, the same way a doc page does, so a hit is a doc the
 * visitor may open: never another tenant's doc, nor a members doc for someone
 * who is not signed in. Answers `{ results: [{ title, path, snippet }] }`,
 * empty for a query too short to search.
 */
export async function GET(request: NextRequest) {
  const query = (request.nextUrl.searchParams.get('q') ?? '').slice(
    0,
    DOCS_SEARCH_MAX_LENGTH
  );

  // The proxy leaves `/api` open, so the gate a gated site's pages sit behind
  // is checked here: docs are site content
  if (!passesSiteGate(request.cookies.get(SITE_GATE_COOKIE)?.value)) {
    return NextResponse.json(
      { error: 'Site gated', results: [] },
      { status: 401, headers: noStore }
    );
  }

  try {
    // Published docs only, draft mode or not: the proxy's stale-draft cleanup
    // skips `/api`, so a leftover draft cookie proves no editor, and the ranked
    // text is the live doc's anyway
    const runtime = await payloadRuntime({ asVisitor: true });
    const results = await searchDocs(runtime, query, { draft: false });

    return NextResponse.json({ results }, { headers: noStore });
  } catch (error) {
    console.error(`Docs search error (${errorKind(error)})`);

    return NextResponse.json(
      { error: 'Search failed', results: [] },
      { status: 500, headers: noStore }
    );
  }
}
