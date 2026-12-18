import { normaliseForSearch } from '@codeware/shared/util/docs/search';
import type { PostgresAdapter } from '@payloadcms/db-postgres';

import type { PayloadRuntime } from '../payload-runtime.types';

import { docsReadQuery } from './docs-read-query';

/** One search hit, as the site shows it */
export type DocSearchResult = {
  title: string;
  path: string;
  /** Plain text around the hit, or empty */
  snippet: string;
};

/** Below this many characters a query finds nothing */
export const DOCS_SEARCH_MIN_LENGTH = 2;
/** A longer query is cut here */
export const DOCS_SEARCH_MAX_LENGTH = 100;
/** Candidates ranked before access decides */
const CANDIDATES = 50;
/** Hits returned */
const RESULTS = 10;
/** Full-text hits under which the trigram fallback joins in */
const FALLBACK_BELOW = 5;
/** Words of the query that count */
const MAX_WORDS = 8;

const strip = (token: string) => token.replace(/[^\p{L}\p{N}]/gu, '');

/**
 * The `to_tsquery('simple', …)` text of a search.
 *
 * Each word matches as a whole or by all its parts, so `getTenantContext`
 * finds `gettenantcontext` or `get & tenant & context`, the same tokens the
 * search text holds (`normaliseForSearch` on both sides). The last word is a
 * prefix, so `getTen` already finds it while typing. Tokens are letters and
 * digits only, so the text never carries tsquery syntax from the visitor.
 *
 * @returns The tsquery, or `null` when nothing searchable is left
 */
export function docsTsQuery(query: string): string | null {
  const words = query
    .slice(0, DOCS_SEARCH_MAX_LENGTH)
    // Split where `normaliseForSearch` ends an identifier, so `apps/cms` is
    // two words that must both match, not one identifier with parts
    .split(/[^\p{L}\p{N}_.-]+/u)
    .map((word) => normaliseForSearch(word).split(' ').map(strip))
    .map((tokens) => tokens.filter(Boolean))
    .filter((tokens) => tokens.length > 0)
    .slice(0, MAX_WORDS);

  const groups = words.map(([whole, ...rest], i) => {
    const prefix = i === words.length - 1 ? ':*' : '';
    const parts = [...new Set(rest)].filter((part) => part !== whole);
    if (!parts.length) {
      return `${whole}${prefix}`;
    }
    const lastPart = parts.length - 1;
    const allParts = parts
      .map((part, j) => `${part}${j === lastPart ? prefix : ''}`)
      .join(' & ');
    return `(${whole}${prefix} | (${allParts}))`;
  });

  return groups.length ? groups.join(' & ') : null;
}

type Row = { id: number | string; snippet?: string | null };

/**
 * Search the docs of the tenant being served.
 *
 * Two phases, so search filters in the same place as reading a doc:
 *
 * 1. SQL ranks candidate ids within the served tenant only: full text over the
 *    search text, title weighted up, and a trigram match on title and path
 *    when full text finds few, for typos and partial words.
 * 2. The candidates are read through `docsReadQuery`, as `getDoc` reads a doc,
 *    so status, draft mode, visibility and tenant are its rules. A candidate
 *    it drops is never shown, snippet included.
 *
 * The rank order is kept. Snippets are made for the kept docs only.
 */
export async function searchDocs(
  runtime: PayloadRuntime,
  query: string,
  options: { draft?: boolean } = {}
): Promise<Array<DocSearchResult>> {
  const { payload } = runtime;
  const { draft } = options;

  const text = query.trim().slice(0, DOCS_SEARCH_MAX_LENGTH);
  if (text.length < DOCS_SEARCH_MIN_LENGTH) {
    return [];
  }
  const tenant = runtime.tenantConfig?.tenant.id ?? runtime.payload.tenant?.id;
  const tsquery = docsTsQuery(text);
  const adapter = payload.db as unknown as PostgresAdapter;
  const table = adapter.tables?.['docs'];
  if (tenant == null || !table) {
    return [];
  }

  // Loaded on first use: the barrel reaches cms jest specs, which can't load
  // the ESM-only adapter at runtime
  const { sql } = await import('@payloadcms/db-postgres');
  const run = async (statement: ReturnType<typeof sql>) =>
    ((await adapter.execute({ db: adapter.drizzle, sql: statement })).rows ??
      []) as Array<Row>;

  const ids: Array<number | string> = [];

  if (tsquery) {
    const rows = await run(sql`
      SELECT d.id
      FROM ${table} d, to_tsquery('simple', ${tsquery}) q
      WHERE d.tenant_id = ${tenant}
        AND to_tsvector('simple', coalesce(d.search_text, '')) @@ q
      ORDER BY ts_rank_cd(
        setweight(to_tsvector('simple', coalesce(d.title, '')), 'A') ||
        setweight(to_tsvector('simple', coalesce(d.search_text, '')), 'D'),
        q
      ) DESC, d.id
      LIMIT ${CANDIDATES}`);
    ids.push(...rows.map((row) => row.id));
  }

  if (ids.length < FALLBACK_BELOW) {
    const rows = await run(sql`
      SELECT d.id
      FROM ${table} d
      WHERE d.tenant_id = ${tenant}
        AND greatest(word_similarity(${text}, d.title), word_similarity(${text}, d.path)) > 0.3
      ORDER BY greatest(word_similarity(${text}, d.title), word_similarity(${text}, d.path)) DESC, d.id
      LIMIT ${CANDIDATES}`);
    for (const { id } of rows) {
      if (!ids.some((known) => String(known) === String(id))) {
        ids.push(id);
      }
    }
  }

  if (!ids.length) {
    return [];
  }

  // The fallback may add past the cap; the read's limit must not drop the
  // best ranked, so the cut is made here, in rank order
  ids.splice(CANDIDATES);
  const read = docsReadQuery(runtime, draft, { id: { in: ids } });
  if (!read) {
    return [];
  }
  const { docs } = await payload.find({
    collection: 'docs',
    where: read.where,
    depth: 0,
    draft,
    limit: CANDIDATES,
    pagination: false,
    overrideAccess: read.overrideAccess,
    user: payload.authenticatedUser,
    select: { title: true, path: true }
  });

  const kept = ids
    .map((id) => docs.find((doc) => String(doc.id) === String(id)))
    .filter((doc): doc is NonNullable<typeof doc> => Boolean(doc))
    .slice(0, RESULTS);
  if (!kept.length) {
    return [];
  }

  const snippets = new Map<string, string>();
  if (tsquery) {
    const keptIds = kept.map((doc) => doc.id);
    const rows = await run(sql`
      SELECT d.id, ts_headline(
        'simple',
        left(coalesce(nullif(d.markdown, ''), d.search_text, d.title, ''), 20000),
        to_tsquery('simple', ${tsquery}),
        'MaxFragments=1, MaxWords=24, MinWords=10, StartSel=<<, StopSel=>>'
      ) AS snippet
      FROM ${table} d
      WHERE d.id IN (${sql.join(
        keptIds.map((id) => sql`${id}`),
        sql`, `
      )})`);
    for (const row of rows) {
      snippets.set(String(row.id), plainSnippet(row.snippet ?? ''));
    }
  }

  return kept.map((doc) => ({
    title: doc.title,
    path: doc.path,
    snippet: snippets.get(String(doc.id)) ?? ''
  }));
}

/** The snippet as plain text: no hit markers, no markdown syntax, one line */
export function plainSnippet(snippet: string): string {
  return (
    snippet
      .replace(/<<|>>/g, '')
      // `_` stays: it joins identifiers such as `get_tenant_context`
      .replace(/[#*`>|[\]]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}
