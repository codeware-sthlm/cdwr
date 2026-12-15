import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres';

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."platform_settings" ADD COLUMN IF NOT EXISTS "showcase_mail_sink" varchar DEFAULT 'showcase@cdwr.io' NOT NULL;`);

  // The sink moves here from SHOWCASE_MAIL_SINK: a host that set another
  // mailbox keeps it, so nothing changes on the day of the switch
  const fromEnv = process.env['SHOWCASE_MAIL_SINK']?.trim();
  if (fromEnv && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromEnv)) {
    await db.execute(sql`
     UPDATE "payload"."platform_settings" SET "showcase_mail_sink" = ${fromEnv};`);
  }
}

export async function down({
  db,
  payload,
  req
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."platform_settings" DROP COLUMN IF EXISTS "showcase_mail_sink";`);
}
