import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres';

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  // contract: the release before only updates the one existing row, which never names email_name, and inserts one only into an empty table (the seed)
  await db.execute(sql`
   ALTER TYPE "payload"."enum_payload_jobs_log_task_slug" ADD VALUE IF NOT EXISTS 'reset-showcases';
  ALTER TYPE "payload"."enum_payload_jobs_task_slug" ADD VALUE IF NOT EXISTS 'reset-showcases';
  ALTER TABLE "payload"."platform_settings" ADD COLUMN IF NOT EXISTS "email_name" varchar;
  -- The existing row keeps today's name so no email goes out unnamed after the deploy
  UPDATE "payload"."platform_settings" SET "email_name" = 'Codeware CMS' WHERE "email_name" IS NULL;
  ALTER TABLE "payload"."platform_settings" ALTER COLUMN "email_name" SET NOT NULL;`);
}

export async function down({
  db,
  payload,
  req
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."platform_settings" DROP COLUMN IF EXISTS "email_name";`);
}
