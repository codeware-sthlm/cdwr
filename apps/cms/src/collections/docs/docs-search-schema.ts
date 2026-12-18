import type { PostgresAdapterArgs } from '@payloadcms/db-postgres';
import { sql } from '@payloadcms/db-postgres/drizzle';
import { index } from '@payloadcms/db-postgres/drizzle/pg-core';

/**
 * The docs search indexes, declared so a dev push keeps them instead of
 * dropping indexes it doesn't know. The migration creates the same ones.
 *
 * - Full text over the search text, with the `simple` configuration
 * - Trigrams over title and path, for the fallback on typos and partial words
 */
type PostgresSchemaHook = NonNullable<
  PostgresAdapterArgs['afterSchemaInit']
>[number];

export const docsSearchSchema: PostgresSchemaHook = ({
  schema,
  extendTable
}) => {
  const docs = schema.tables['docs'];
  if (!docs) {
    return schema;
  }

  extendTable({
    table: docs,
    extraConfig: () => ({
      docs_search_text_fts_idx: index('docs_search_text_fts_idx').using(
        'gin',
        sql`to_tsvector('simple', coalesce("search_text", ''))`
      ),
      docs_title_trgm_idx: index('docs_title_trgm_idx').using(
        'gin',
        sql`"title" gin_trgm_ops`
      ),
      docs_path_trgm_idx: index('docs_path_trgm_idx').using(
        'gin',
        sql`"path" gin_trgm_ops`
      )
    })
  });

  return schema;
};
