import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres';
import { z } from 'zod';

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."platform_settings" ADD COLUMN IF NOT EXISTS "email_address" varchar;`);

  // The address moves here from SMTP_FROM_ADDRESS: a host that set one keeps
  // it, so nothing changes on the day of the switch
  const fromEnv = process.env['SMTP_FROM_ADDRESS']?.trim();
  if (fromEnv && z.string().email().safeParse(fromEnv).success) {
    await db.execute(sql`
     UPDATE "payload"."platform_settings" SET "email_address" = ${fromEnv};`);
  }
}

export async function down({
  db,
  payload,
  req
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."platform_settings" DROP COLUMN IF EXISTS "email_address";`);
}
