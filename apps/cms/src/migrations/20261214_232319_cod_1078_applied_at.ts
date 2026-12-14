import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres';

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."pages" ADD COLUMN IF NOT EXISTS "applied_at" timestamp(3) with time zone;
  ALTER TABLE "payload"."_pages_v" ADD COLUMN IF NOT EXISTS "version_applied_at" timestamp(3) with time zone;
  ALTER TABLE "payload"."posts" ADD COLUMN IF NOT EXISTS "applied_at" timestamp(3) with time zone;
  ALTER TABLE "payload"."_posts_v" ADD COLUMN IF NOT EXISTS "version_applied_at" timestamp(3) with time zone;`);
}

export async function down({
  db,
  payload,
  req
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."pages" DROP COLUMN IF EXISTS "applied_at";
  ALTER TABLE "payload"."_pages_v" DROP COLUMN IF EXISTS "version_applied_at";
  ALTER TABLE "payload"."posts" DROP COLUMN IF EXISTS "applied_at";
  ALTER TABLE "payload"."_posts_v" DROP COLUMN IF EXISTS "version_applied_at";`);
}
