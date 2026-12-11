import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres';

// A database that ran with push (`DISABLE_DB_PUSH=false`) may hold all of this
// already, so every statement is duplicate-safe.
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   DO $$ BEGIN
    CREATE TYPE "payload"."enum_tenant_mail_sender_kind" AS ENUM('default', 'own');
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;
  ALTER TABLE "payload"."tenants" ADD COLUMN IF NOT EXISTS "mail_sender_kind" "payload"."enum_tenant_mail_sender_kind" DEFAULT 'default';
  ALTER TABLE "payload"."tenants" ADD COLUMN IF NOT EXISTS "mail_sender_name" varchar;
  ALTER TABLE "payload"."tenants" ADD COLUMN IF NOT EXISTS "mail_sender_address" varchar;
  ALTER TABLE "payload"."tenants" ADD COLUMN IF NOT EXISTS "mail_sender_domain" varchar;`);
}

export async function down({
  db,
  payload,
  req
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."tenants" DROP COLUMN IF EXISTS "mail_sender_kind";
  ALTER TABLE "payload"."tenants" DROP COLUMN IF EXISTS "mail_sender_name";
  ALTER TABLE "payload"."tenants" DROP COLUMN IF EXISTS "mail_sender_address";
  ALTER TABLE "payload"."tenants" DROP COLUMN IF EXISTS "mail_sender_domain";
  DROP TYPE IF EXISTS "payload"."enum_tenant_mail_sender_kind";`);
}
