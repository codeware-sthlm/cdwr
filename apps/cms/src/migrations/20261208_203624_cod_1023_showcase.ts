import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres';

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  // `IF NOT EXISTS` keeps this re-runnable on a single connection, which
  // `nx verify cms` relies on when it re-applies the last migration.
  await db.execute(sql`
   ALTER TABLE "payload"."tenants" ADD COLUMN IF NOT EXISTS "showcase" boolean DEFAULT false;
  ALTER TABLE "payload"."tenants" ADD COLUMN IF NOT EXISTS "demo_password" varchar;`);
}

export async function down({
  db,
  payload,
  req
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."tenants" DROP COLUMN IF EXISTS "showcase";
  ALTER TABLE "payload"."tenants" DROP COLUMN IF EXISTS "demo_password";`);
}
