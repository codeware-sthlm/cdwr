import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres';

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."tenants" ADD COLUMN "showcase_reset_at" timestamp(3) with time zone;
  ALTER TABLE "payload"."tenants" ADD COLUMN "showcase_reset_outcome" varchar;`);
}

export async function down({
  db,
  payload,
  req
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."tenants" DROP COLUMN "showcase_reset_at";
  ALTER TABLE "payload"."tenants" DROP COLUMN "showcase_reset_outcome";`);
}
