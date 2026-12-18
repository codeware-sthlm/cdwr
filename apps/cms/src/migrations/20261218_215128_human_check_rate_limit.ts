import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres';

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  // The release reads no app env, so a host value can't be carried over here;
  // 60 is what production runs without one
  await db.execute(sql`
   ALTER TABLE "payload"."platform_settings" ADD COLUMN IF NOT EXISTS "human_check_rate_limit" numeric DEFAULT 60;`);
}

export async function down({
  db,
  payload,
  req
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."platform_settings" DROP COLUMN IF EXISTS "human_check_rate_limit";`);
}
