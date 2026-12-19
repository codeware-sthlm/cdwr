import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres';

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."docs" ADD COLUMN IF NOT EXISTS "source_committed_at" timestamp(3) with time zone;
  ALTER TABLE "payload"."_docs_v" ADD COLUMN IF NOT EXISTS "version_source_committed_at" timestamp(3) with time zone;`);
}

export async function down({
  db,
  payload,
  req
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."docs" DROP COLUMN IF EXISTS "source_committed_at";
  ALTER TABLE "payload"."_docs_v" DROP COLUMN IF EXISTS "version_source_committed_at";`);
}
