import { docSearchText } from '@codeware/shared/util/docs/search';
import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres';

type DocRow = {
  id: number;
  title: string | null;
  markdown: string | null;
  content: unknown;
};

// Expand only. A database that ran with push (`DISABLE_DB_PUSH=false`) may hold
// all of this already, so every statement is duplicate-safe. The backfill makes
// every existing doc searchable before its next save.
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  ALTER TABLE "payload"."docs" ADD COLUMN IF NOT EXISTS "search_text" varchar;
  ALTER TABLE "payload"."_docs_v" ADD COLUMN IF NOT EXISTS "version_search_text" varchar;
  CREATE INDEX IF NOT EXISTS "docs_search_text_fts_idx" ON "payload"."docs" USING gin (to_tsvector('simple', coalesce("search_text", '')));
  CREATE INDEX IF NOT EXISTS "docs_title_trgm_idx" ON "payload"."docs" USING gin ("title" gin_trgm_ops);
  CREATE INDEX IF NOT EXISTS "docs_path_trgm_idx" ON "payload"."docs" USING gin ("path" gin_trgm_ops);`);

  const { rows } = await db.execute(
    sql`SELECT "id", "title", "markdown", "content" FROM "payload"."docs" WHERE "search_text" IS NULL`
  );
  for (const doc of rows as Array<DocRow>) {
    await db.execute(
      sql`UPDATE "payload"."docs" SET "search_text" = ${docSearchText(doc)} WHERE "id" = ${doc.id}`
    );
  }
}

export async function down({
  db,
  payload,
  req
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DROP INDEX IF EXISTS "payload"."docs_search_text_fts_idx";
  DROP INDEX IF EXISTS "payload"."docs_title_trgm_idx";
  DROP INDEX IF EXISTS "payload"."docs_path_trgm_idx";
  ALTER TABLE "payload"."docs" DROP COLUMN IF EXISTS "search_text";
  ALTER TABLE "payload"."_docs_v" DROP COLUMN IF EXISTS "version_search_text";`);
}
